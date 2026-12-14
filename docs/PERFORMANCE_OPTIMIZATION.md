# Softoi Admin performance optimization

This change set is isolated on `performance/softoi-admin-optimization`. It does not modify `main`.

## Changes in this branch

### Dashboard query efficiency
- Today's completed sales are now fetched with a PostgreSQL aggregate instead of loading every order from today into Node.js.
- Today's order count is returned by the same aggregate.
- Item-level discounts are summed by Prisma rather than transferring every completed order item.
- Cost of goods sold is calculated in PostgreSQL with a join and SUM instead of transferring all historical order items and product cost fields to the application.
- Removed the unused product image URL from the dashboard product query.

The profit calculation intentionally retains the existing convention: historical order cost uses the product's current `costPrice`, because the order item schema does not snapshot cost at sale time. This is an approximation, not historical COGS.

### Orders and customers page efficiency
- Customers now loads only 50 rows per page, selects only fields used in the table, and requests order counts only for those displayed customers.
- Customer export retrieves the full dataset only after an authenticated export request.
- Orders now loads 50 rows per page with only the table fields selected, rather than always loading the latest 100 orders.
- Order export retrieves all rows matching the active channel/status filters only after an authenticated export request.
- Both pages use stable secondary ID ordering so pagination does not shuffle rows with identical timestamps.

### Product thumbnail loading
- Shared product thumbnails now declare intrinsic width/height and use browser-native lazy loading with asynchronous decoding.
- This avoids eagerly fetching offscreen thumbnails and reserves their layout space to reduce image-related layout shifts. The product image host/configuration is left unchanged because product URLs may be user-supplied external URLs.

### Stock History page efficiency
- Stock History now displays 50 movements per page instead of fetching up to 200 rows for every request.
- Movement type, product search, and date filters are applied in the database; invalid date/type values are ignored safely.
- Order-number references are resolved only for movements on the current page.
- Full filtered history is fetched only when an authenticated export is requested, so the spreadsheet is no longer limited to the visible page.
- Stable movement-date plus ID ordering keeps pagination deterministic.

### POS cart stock correctness and write efficiency
- Stock validation now totals requested quantities by product. Repeated lines for the same product can no longer independently pass validation when their combined quantity exceeds available stock.
- Stock movement rows retain one row per cart line and use a continuous before/after stock sequence.
- Product stock is updated once per unique product rather than once per cart line.

### POS product catalogue efficiency
- Initial POS rendering now fetches only the first 24 active products rather than the entire catalogue.
- Product search across name, SKU, and product code, plus category browsing, is performed by an authenticated server action with database-side filters and a narrow select.
- Additional results are fetched 24 at a time through an explicit Load more control; request-version checks prevent stale search responses from being appended after the user changes filters.
- The POS cart, discounts, payment selection, stall selection, and checkout behavior remain client-side and unchanged.

### Order cancellation efficiency
- Product stock is loaded in one query instead of one query per order item.
- Stock restoration ledger rows are created with `createMany`.
- Product stock is updated once per unique product while preserving a continuous stock movement history, including repeated product lines.

### Dashboard and client-bundle performance
- Replaced the dashboard's full active-product fetch and JavaScript-side inventory calculations with one PostgreSQL aggregate for product count, units, low-stock count, out-of-stock count, and inventory value.
- Fetch only the five low-stock products actually rendered on the dashboard.
- Defer the `xlsx` package in the Products import and spreadsheet export components until the user opens/imports or exports a file. This keeps spreadsheet parsing/writing code out of the initial Products route client bundle.

## Compatibility and safety

- Existing database schema and records are unchanged.
- No migration, database reset, destructive operation, or production deployment is included.
- Existing order totals, discount conventions, stock movement reasons and reference IDs are preserved.
- The dashboard's COGS query uses the mapped PostgreSQL table names `order_items`, `orders`, and `products`, and the existing camel-case column names.

## Verification plan

A detailed staging regression checklist and measurement worksheet is maintained in `docs/STAGING_VERIFICATION.md`. The CI workflow now provisions a disposable PostgreSQL 16 service, applies the Prisma schema with `db push`, and sets `TEST_DATABASE_URL` so database integration tests run rather than being skipped. Commit `4e4a920` passed lint, TypeScript, all 100 tests (0 skipped), and the production build. The matching Vercel preview deployment also reports Ready.

Run these checks from the repository root:

```bash
npm ci
npx prisma generate
npm run lint
npx tsc --noEmit
npm test
npm run build
```

Run the following functional checks against a staging database (never production test data):

1. Dashboard: compare today's sales, today's order count, all-time net sales, discounts, net cost and profit against the pre-change dashboard for the same database snapshot.
2. POS: sell two separate cart lines for the same product where their combined quantity is within stock. Confirm both order lines and two sequential stock movement entries are created and stock is reduced by the combined quantity.
3. POS rejection: repeat with combined quantity greater than available stock. Confirm the sale is rejected and no order, order items, stock movements or stock changes are committed.
4. POS rollback: simulate a database failure during the transaction and confirm all related writes roll back.
5. Cancellation: cancel an order containing repeated product lines. Confirm stock is restored by the combined quantity and each order line has a corresponding restoration ledger entry with continuous previous/new quantities.
6. Regression: exercise single-line POS sales, discounts, zero-cost products, products without an assigned product relation, and cancellation of an already-cancelled order.
7. Performance: compare query count, database execution time, Vercel function duration and response latency over the same data volume. Record p50/p95 over repeated requests.

## Follow-up optimization candidates

These require separate design and regression work to preserve existing export/import semantics:
- Server-side pagination for Products and Inventory, plus on-demand full-filtered server-side exports, is now implemented on this branch. Complete staging verification before merging.
- Query/index review using Neon query insights and PostgreSQL `EXPLAIN (ANALYZE, BUFFERS)`.
- Historical cost snapshots on order items if accurate historical gross profit is required. This would require a reviewed schema migration and a backfill policy.


### Follow-up correctness and query improvements
- POS checkout, manual stock-in/out/adjustment, and order cancellation now take PostgreSQL row locks for the affected products in stable ID order before reading and writing stock. This serializes overlapping stock mutations and prevents stale read/overwrite races between these workflows.
- Order cancellation also locks the order row before checking its status, so duplicate concurrent cancellation requests cannot restore the same order twice.
- Product stock-status filters are now combined with the other filters in SQL and paginated there, rather than loading a potentially large list of stock-status product IDs into the application.
- Fixed date-format validation in Stock History and its export path so valid YYYY-MM-DD filters are accepted.

These changes still require the concurrency and filter regression checks in the staging checklist. Row locking is a correctness safeguard, not a substitute for measured query plans or load testing.


### Low-stock and product-performance report scalability
- Low Stock now uses a database-side count and a 50-row page ordered by current stock, product name, and ID. It no longer loads every active product into Node.js and filters/sorts in memory.
- Low-stock export is an authenticated on-demand query that still exports every matching product rather than only the visible page.
- Product Performance now aggregates completed order lines in PostgreSQL, returns summary totals separately, and loads only the top 50 product groups for the current page. Its full filtered export is generated on demand.
- Product Performance date filters are validated as real YYYY-MM-DD dates and use a half-open UTC date range, including the full selected end date.


### Automated concurrency regression coverage
- Extracted the shared PostgreSQL row-lock operations into `src/lib/stock/locks.ts`, used by POS checkout, manual inventory mutations, and order cancellation.
- Added real-PostgreSQL integration tests that run concurrent stock decrements and concurrent cancellations. They verify only one sale can consume the final available units and a completed order restores stock only once.
- Product import now writes products and their initial-stock ledger rows in one bounded interactive transaction, preventing partially imported stock without matching ledger entries.
- Product creation now validates initial and minimum stock as whole numbers before attempting integer-column writes.
- The full Settings data export now defers loading the XLSX library until the user requests the export.


### Remaining work that needs staging data or a separate design
- Stall detail and stall-by-artisan pages still read full order histories and aggregate them in application memory. Rework these into SQL aggregates only after validating their discount-allocation, current-cost, artisan grouping, product snapshot, and daily-sales semantics against a representative staging fixture.
- Artisans, Categories, and Stalls master lists remain unpaginated. These are expected to be lower-cardinality than Products/Orders; measure their row counts and route cost before adding pagination/export changes.
- Settings > Export All Data still fetches every table for the requested full workbook. XLSX loading is deferred until click, but the export itself is still memory-bound; consider server-generated/streamed output if real datasets approach function memory or response limits.
- Neon EXPLAIN plans, Vercel route timings, browser Core Web Vitals, and p50/p95 before/after measurements remain unrecorded. No numeric performance gain should be claimed until these are measured.
