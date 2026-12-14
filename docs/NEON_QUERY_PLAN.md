# Neon PostgreSQL query-plan review

This is a read-only diagnostic plan for the Softoi Admin database. It deliberately does not create indexes, enable extensions, vacuum tables, or change production data. Run the SELECT statements in the Neon SQL Editor against a representative staging database first.

## Current query patterns found in the application

| Area | Query shape | Existing schema indexes | What to verify |
|---|---|---|---|
| Products | Active/archive status, optional category/type, newest first, 50 rows | Product categoryId and status; productCode and SKU are unique | Whether the planner sorts a large candidate set or scans many rows for the selected filters |
| Inventory | Active products, optional name/SKU/productCode substring search, name sort, 50 rows | Product status; productCode and SKU unique | Whether status filtering plus name sort benefits from a composite index; substring search is a separate problem |
| Orders | Optional channel/status filters, orderDate DESC, first 50 | Orders salesChannel, status, orderDate individually; orderNumber unique | Whether bitmap index combination or a composite index is cheaper |
| Stock history | Optional movement type/date range, movementDate DESC, first 50 | StockMovement movementType and movementDate individually; productId individually | Whether a type/date or product/date composite index reduces scanned rows |
| Dashboard COGS | Join all completed orders to order_items and products, aggregate quantity × current product cost | Orders status; OrderItem orderId and productId | Join order, rows read, buffer hits/reads and aggregate time |
| Stall revenue | Completed orders grouped by stallId | Orders status and stallId individually | Whether a partial/composite index on completed orders with a stallId is justified |

Important query-shape observation: Prisma `contains` with case-insensitive mode typically becomes a leading-wildcard ILIKE pattern (`%term%`). A normal B-tree index on name/SKU/productCode will not accelerate that pattern. Do not add ordinary text B-tree indexes expecting them to fix substring search.

The Products page now applies stock-status conditions together with search/category/type/status filters in the SQL count and paginated ID query. This avoids transferring a potentially large stock-status ID list into Node.js. Compare the SQL path against the default Prisma path for representative filters and verify both return identical row counts.

## 1. Confirm table sizes and existing indexes

```sql
SELECT
  schemaname,
  relname AS table_name,
  n_live_tup AS estimated_live_rows,
  n_dead_tup AS estimated_dead_rows,
  seq_scan,
  idx_scan,
  last_analyze,
  last_autoanalyze
FROM pg_stat_user_tables
WHERE schemaname = 'public'
  AND relname IN ('products', 'orders', 'order_items', 'stock_movements')
ORDER BY relname;

SELECT
  tablename,
  indexname,
  indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN ('products', 'orders', 'order_items', 'stock_movements')
ORDER BY tablename, indexname;
```

The row counts are estimates. Run ANALYZE only as an intentional maintenance action after assessing its operational impact; this runbook is read-only.

## 2. Inspect query statistics, if pg_stat_statements is already enabled

```sql
SELECT
  calls,
  round(total_exec_time::numeric, 1) AS total_ms,
  round(mean_exec_time::numeric, 2) AS mean_ms,
  rows,
  shared_blks_hit,
  shared_blks_read,
  left(query, 1200) AS query_sample
FROM pg_stat_statements
WHERE query ILIKE ANY (ARRAY[
  '%FROM "products"%',
  '%FROM "orders"%',
  '%stock_movements%',
  '%order_items%'
])
ORDER BY total_exec_time DESC
LIMIT 25;
```

If the view is unavailable, do not enable the extension or change Neon settings just for this review. Use the EXPLAIN statements below and Neon Query/Monitoring insights available in the project's console.

## 3. Run representative EXPLAIN plans

Use values that match real staging data distribution. Replace the sample status/channel/date values if necessary. `EXPLAIN (ANALYZE, BUFFERS)` executes the SELECT, so use only these read-only SELECT statements and a staging database for repeatable measurements.

### Products: active list, newest first

```sql
EXPLAIN (ANALYZE, BUFFERS, VERBOSE)
SELECT id, name, "productCode", sku, "categoryId", "productType",
       "currentStock", "minimumStock", "sellingPrice", status, "createdAt"
FROM products
WHERE status = 'ACTIVE'
ORDER BY "createdAt" DESC, id ASC
LIMIT 50 OFFSET 0;
```

### Products: category/type filters

```sql
EXPLAIN (ANALYZE, BUFFERS, VERBOSE)
SELECT id, name, "createdAt"
FROM products
WHERE status = 'ACTIVE'
  AND "categoryId" = '<REAL_STAGING_CATEGORY_ID>'
  AND "productType" = 'FINISHED_PRODUCT'
ORDER BY "createdAt" DESC, id ASC
LIMIT 50 OFFSET 0;
```

### Orders: completed orders by date

```sql
EXPLAIN (ANALYZE, BUFFERS, VERBOSE)
SELECT id, "orderNumber", total, status, "orderDate"
FROM orders
WHERE status = 'COMPLETED'
ORDER BY "orderDate" DESC
LIMIT 50;
```

### Stock history: latest movements

```sql
EXPLAIN (ANALYZE, BUFFERS, VERBOSE)
SELECT id, "productId", "movementType", quantity, "movementDate"
FROM stock_movements
ORDER BY "movementDate" DESC
LIMIT 50;
```

### Stock history: one product over time

```sql
EXPLAIN (ANALYZE, BUFFERS, VERBOSE)
SELECT id, "movementType", quantity, "movementDate"
FROM stock_movements
WHERE "productId" = '<REAL_STAGING_PRODUCT_ID>'
ORDER BY "movementDate" DESC
LIMIT 200;
```

### Dashboard: cost aggregation

```sql
EXPLAIN (ANALYZE, BUFFERS, VERBOSE)
SELECT COALESCE(SUM(oi.quantity * COALESCE(p."costPrice", 0)), 0) AS total_cost
FROM order_items AS oi
INNER JOIN orders AS o ON o.id = oi."orderId"
LEFT JOIN products AS p ON p.id = oi."productId"
WHERE o.status = 'COMPLETED';
```

### Stall revenue aggregation

```sql
EXPLAIN (ANALYZE, BUFFERS, VERBOSE)
SELECT "stallId", SUM(total), COUNT(*)
FROM orders
WHERE status = 'COMPLETED' AND "stallId" IS NOT NULL
GROUP BY "stallId";
```

## 4. Index candidates — hypotheses only, not approved migrations

Consider these only if the measured plans show repeated large scans/sorts and the workload justifies the write/storage cost:

- Products: `(status, "createdAt" DESC)` for the default Products listing; possibly `(categoryId, status, "createdAt" DESC)` for a frequently used category-filtered listing.
- Orders: `(status, "orderDate" DESC)` for completed-order dashboards; a separate `(salesChannel, status, "orderDate" DESC)` only if channel + status filters are common and the plan benefits.
- Stock movements: `("productId", "movementDate" DESC)` for per-product history; possibly `("movementType", "movementDate" DESC)` for movement-type/date filtering.
- Completed stall revenue: a partial index on `"stallId"` for rows where status is COMPLETED and stallId is not null, if the grouped query is materially expensive.
- Substring search: evaluate pg_trgm GIN indexes on the searched text columns only if search latency and table size justify their write/storage overhead, and after confirming extension support/permissions in the target Neon project.

Do not create all of these by default. A sequential scan can be the correct plan for small tables or queries that read a large share of rows. Every index slows writes and consumes storage.

## 5. What to capture for each plan

Record:
- exact SQL and representative filter values (remove customer/personal data);
- planning time and execution time;
- actual rows vs estimated rows at each plan node;
- sequential/index scans and rows removed by filter;
- sort method and memory/disk usage;
- shared buffer hits and reads;
- staging table row counts and index definitions.

Compare the same query before and after a proposed index, with the same data distribution. Also measure end-to-end Vercel route latency; database execution time alone is not the full user experience.

## 6. Approval gate before migration

1. Capture baseline plans from staging.
2. Identify the one query with the largest user-facing cost.
3. Propose one targeted index (or query rewrite) with an expected plan change.
4. Add the index through a reviewed Prisma migration or SQL migration file on the feature branch.
5. Re-run the exact EXPLAIN and CI checks.
6. Apply to production only in a planned maintenance/release step after explicit approval.

No production migration or database setting change is part of this branch update.


### Product Performance: grouped ranking query

The report now aggregates in PostgreSQL and paginates the grouped product results. Use representative dates from staging:

```sql
EXPLAIN (ANALYZE, BUFFERS, VERBOSE)
SELECT oi."productId", SUM(oi.quantity) AS units_sold,
       SUM(oi.total) AS revenue, COUNT(*) AS order_lines
FROM order_items oi
JOIN orders o ON o.id = oi."orderId"
WHERE oi."productId" IS NOT NULL
  AND o.status = 'COMPLETED'
GROUP BY oi."productId"
ORDER BY SUM(oi.quantity) DESC, oi."productId" ASC
LIMIT 50 OFFSET 0;
```

### Low Stock: count and page query

```sql
EXPLAIN (ANALYZE, BUFFERS, VERBOSE)
SELECT id, name, "currentStock", "minimumStock"
FROM products
WHERE status = 'ACTIVE'
  AND "currentStock" <= "minimumStock"
ORDER BY "currentStock" ASC, name ASC, id ASC
LIMIT 50 OFFSET 0;
```
