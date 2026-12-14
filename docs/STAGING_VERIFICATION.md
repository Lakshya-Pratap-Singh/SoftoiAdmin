# Staging verification and performance measurement

## Safety rules

- Run this plan only against an isolated staging deployment and staging database.
- Do not use production customer/order data for test transactions.
- Do not run migrations, seed scripts, destructive SQL, stock resets, or load tests against production.
- Keep the performance PR open and unmerged until functional checks and measurements are reviewed.
- Use the same staging dataset and comparable deployment/runtime settings for baseline and optimized measurements.

## Test setup record

Fill this in before testing:

| Field | Baseline (main) | Optimized branch |
|---|---|---|
| Deployment URL | | |
| Commit SHA | | |
| Database snapshot / dataset ID | | |
| Product count | | |
| Order count | | |
| Stock movement count | | |
| Test date/time and region | | |
| Browser/device/network | | |

Use an anonymized staging copy. If the staging database cannot be reset to the same snapshot, record the difference and do not present the comparison as a controlled before/after result.

## Functional regression checklist

### Dashboard
- [ ] Today's completed sales and order count match the baseline for the same snapshot.
- [ ] Net sales, discounts, cost and profit match the previous implementation, noting that COGS uses current product cost rather than historical sale-time cost.
- [ ] Inventory product count, total units, low-stock count, out-of-stock count and inventory value match a direct staging SQL calculation.
- [ ] The five displayed low-stock products are valid and correctly ordered.

### POS catalogue
- [ ] Initial render shows the first 24 active products and does not transfer the entire active catalogue.
- [ ] Search by product name returns expected products.
- [ ] Search by SKU and product code returns expected products.
- [ ] Category selection returns only products in that category.
- [ ] Search and category changes while a request is in flight do not show stale results.
- [ ] Load more appends the next page without duplicates or gaps.
- [ ] Empty search results show the empty state and recover after clearing the query.
- [ ] Unauthenticated server-action calls are rejected.

### POS sale and stock ledger
- [ ] A normal one-product sale succeeds and reduces stock correctly.
- [ ] A cart with two lines for the same product succeeds when combined quantity is within stock; stock decreases by the combined quantity and ledger rows have continuous before/after quantities.
- [ ] The same cart is rejected when combined quantity exceeds stock; no order, order items, movements or stock changes are committed.
- [ ] Discounts, payment method, customer details and stall selection persist correctly.
- [ ] A transaction failure rolls back all related writes.
- [ ] Automated PostgreSQL integration test: run two simultaneous sales for the final available units. Confirm total committed quantity never exceeds stock; one request waits or is rejected, and stock does not go negative.
- [ ] Repeat the concurrent sale test through the authenticated POS UI on staging, including its order and stock-movement records.
- [ ] Run POS checkout concurrently with manual stock-out and stock-in for the same product. Confirm the final stock equals the serially applied operations and the ledger before/after values form a continuous sequence.
- [ ] Run stock-in for a finished product with a BOM concurrently with a sale of one of its components. Confirm component stock is not overwritten and never oversold when negative stock is disabled.
- [ ] Automated PostgreSQL integration test: submit two cancellation transactions for the same completed order simultaneously. Confirm the order is cancelled once and stock is restored exactly once.
- [ ] Repeat cancellation through the staging UI and verify the order detail, stock balance, and ledger.
- [ ] Run overlapping multi-product sales with product IDs in opposite cart orders. Confirm transactions complete without persistent deadlock; retry/report any serialization or deadlock errors.

### Products and Inventory
- [ ] Product list pagination, search, category/status filters and sorting work across page boundaries.
- [ ] Inventory pagination and search return expected rows.
- [ ] Products stock-status filters (in stock, low stock, out of stock) work together with search, category, type, status, and pagination; compare each result set and total count with a direct SQL query.
- [ ] Stock History from/to date filters accept valid YYYY-MM-DD dates, include the full end date, and ignore malformed dates safely.
- [ ] Product create/edit, image handling, stock adjustment and import workflows work.
- [ ] Product creation rejects fractional initial/minimum stock with a clear validation message.
- [ ] A failed product import rolls back both product rows and initial-stock movement rows; successful imports create matching ledger entries.
- [ ] Full exports include all filtered rows, not only the current page.
- [ ] Export column values and totals match the baseline.
- [ ] Import duplicate detection and validation remain correct.

### Customers and Orders
- [ ] Pagination and search/filter combinations work across page boundaries.
- [ ] Customer order counts match the underlying orders.
- [ ] Order detail, status changes and cancellation work.
- [ ] Order cancellation restores stock correctly and creates one continuous restoration ledger sequence per product.
- [ ] Full filtered exports include all matching rows and preserve expected columns.

### Reports
- [ ] Product Performance date filters include the complete selected end date and reject malformed dates safely.
- [ ] Product Performance summary totals match a direct aggregate over completed order lines with non-null product IDs.
- [ ] Product Performance ranking, tie ordering, pagination and full export agree with a direct grouped SQL query.

### Stall analytics
- [ ] Stall detail revenue, completed/cancelled counts, discounts, units, average order value, payment methods, daily sales, artisan revenue, top products and estimated profit match direct SQL calculations.
- [ ] Stall-by-artisan detail totals and its latest-25-order list match the stall-level report, including unassigned products and order-level discount allocation.

### Stock History
- [ ] Movement type, product search and date filters work together.
- [ ] The end date includes the full selected day.
- [ ] Pagination is stable when multiple movements share a timestamp.
- [ ] Order references resolve correctly on the current page.
- [ ] Full filtered export includes every matching movement, including notes and creator/order references where available.

## Performance measurement procedure

Measure baseline and optimized branch using the same staging snapshot, browser, region, and test flow. Run each route at least 5 times after one warm-up request; report median and p95, not a single best result.

| Route / action | Baseline median (ms) | Optimized median (ms) | Baseline p95 (ms) | Optimized p95 (ms) | Notes |
|---|---:|---:|---:|---:|---|
| Dashboard initial load | | | | | |
| Products initial load | | | | | |
| Inventory initial load | | | | | |
| Customers initial load | | | | | |
| Orders initial load | | | | | |
| Stock History initial load | | | | | |
| POS initial load | | | | | |
| POS search response | | | | | |
| POS category change | | | | | |
| POS load more | | | | | |
| Stall detail analytics | | | | | |
| Stall-by-artisan detail | | | | | |
| Full Products export | | | | | |
| Full Stock History export | | | | | |

Record these additional measurements:
- Browser: LCP, INP, CLS and total transferred JavaScript for each representative route.
- Server: Vercel function duration, response size, database query count and slow-query duration.
- Database: EXPLAIN (ANALYZE, BUFFERS) for the representative queries in docs/NEON_QUERY_PLAN.md.
- POS: number of product rows returned on initial load and number of rows returned per subsequent request.

Do not infer improvement from source-code changes alone. Report measured values and test conditions. A smaller initial POS payload is expected by design, but actual latency improvements must be measured.

## Exit criteria

- All applicable functional checks pass.
- Latest CI is green.
- No unexplained differences in business totals, stock, order records, export contents or movement history.
- Baseline/optimized measurements and staging query plans are recorded.
- Any remaining risks are documented and reviewed before merge.
