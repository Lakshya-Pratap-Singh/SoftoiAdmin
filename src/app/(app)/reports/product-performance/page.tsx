import Link from "next/link";
import { Prisma } from "@prisma/client";
import { TrendingUp, Package, IndianRupee, Trophy } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { StatCard } from "@/components/ui/stat-card";
import { ProductAvatar } from "@/components/ui/product-avatar";
import { SpreadsheetExportButtons } from "@/components/ui/spreadsheet-export-buttons";
import { Pagination } from "@/components/ui/pagination";
import { formatCurrency } from "@/lib/utils";
import { getProductPerformanceExportRows } from "@/lib/actions/product-export";

function validDate(value?: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? undefined : date;
}

export default async function ProductPerformancePage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; page?: string }>;
}) {
  const params = await searchParams;
  const fromDate = validDate(params.from);
  const toDate = validDate(params.to);
  const pageSize = 50;
  const requestedPage = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);
  const clauses: Prisma.Sql[] = [
    Prisma.sql`oi."productId" IS NOT NULL`,
    Prisma.sql`o.status::text = 'COMPLETED'`,
  ];
  if (fromDate) clauses.push(Prisma.sql`o."orderDate" >= ${fromDate}`);
  if (toDate) {
    const endExclusive = new Date(toDate);
    endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
    clauses.push(Prisma.sql`o."orderDate" < ${endExclusive}`);
  }
  const whereSql = Prisma.join(clauses, " AND ");

  const [summaryRows] = await Promise.all([
    prisma.$queryRaw<Array<{ productsSold: bigint; totalUnits: bigint; totalRevenue: string }>>(Prisma.sql`
      SELECT
        COUNT(DISTINCT oi."productId")::bigint AS "productsSold",
        COALESCE(SUM(oi.quantity), 0)::bigint AS "totalUnits",
        COALESCE(SUM(oi.total), 0)::text AS "totalRevenue"
      FROM order_items oi
      INNER JOIN orders o ON o.id = oi."orderId"
      WHERE ${whereSql}
    `),
  ]);
  const summary = summaryRows[0];
  const totalCount = Number(summary?.productsSold ?? 0);
  const totalUnits = Number(summary?.totalUnits ?? 0);
  const totalRevenue = Number(summary?.totalRevenue ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);

  const salesRows = totalCount ? await prisma.$queryRaw<Array<{
    productId: string;
    unitsSold: bigint;
    revenue: string;
    orderLines: bigint;
  }>>(Prisma.sql`
    SELECT
      oi."productId" AS "productId",
      SUM(oi.quantity)::bigint AS "unitsSold",
      COALESCE(SUM(oi.total), 0)::text AS revenue,
      COUNT(*)::bigint AS "orderLines"
    FROM order_items oi
    INNER JOIN orders o ON o.id = oi."orderId"
    WHERE ${whereSql}
    GROUP BY oi."productId"
    ORDER BY SUM(oi.quantity) DESC, oi."productId" ASC
    LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
  `) : [];

  const productIds = salesRows.map((row) => row.productId);
  const products = productIds.length ? await prisma.product.findMany({
    where: { id: { in: productIds } },
    select: {
      id: true,
      name: true,
      productCode: true,
      sku: true,
      imageUrl: true,
      currentStock: true,
      categoryId: true,
      category: { select: { name: true } },
      artisan: { select: { id: true, name: true, code: true } },
    },
  }) : [];
  const productById = new Map(products.map((product) => [product.id, product]));
  const ranked = salesRows.flatMap((row, index) => {
    const product = productById.get(row.productId);
    return product ? [{
      product,
      unitsSold: Number(row.unitsSold),
      revenue: row.revenue,
      orderLines: Number(row.orderLines),
      rank: (page - 1) * pageSize + index + 1,
    }] : [];
  });

  return (
    <div>
      <PageHeader
        title="Product Performance"
        description="Every product ranked by units sold, from completed orders."
        actions={
          <SpreadsheetExportButtons
            filename="product-performance"
            getRows={getProductPerformanceExportRows.bind(null, {
              from: fromDate ? params.from : undefined,
              to: toDate ? params.to : undefined,
            })}
          />
        }
      />

      <form className="mb-4 flex flex-wrap items-end gap-2">
        <div>
          <label className="mb-1 block text-xs text-ink-muted">From</label>
          <input
            type="date"
            name="from"
            defaultValue={fromDate ? params.from : ""}
            className="rounded-md border border-border bg-surface px-3.5 py-2.5 text-sm text-ink outline-none focus:border-brand"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs text-ink-muted">To</label>
          <input
            type="date"
            name="to"
            defaultValue={toDate ? params.to : ""}
            className="rounded-md border border-border bg-surface px-3.5 py-2.5 text-sm text-ink outline-none focus:border-brand"
          />
        </div>
        <button
          type="submit"
          className="rounded-md border border-border bg-surface px-4 py-2.5 text-sm font-medium text-ink hover:bg-surface-sunken"
        >
          Filter
        </button>
        {(fromDate || toDate) && (
          <Link href="/reports/product-performance" className="px-2 py-2.5 text-sm text-ink-muted hover:text-ink">
            Clear
          </Link>
        )}
      </form>

      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="Products Sold" value={String(totalCount)} icon={Package} />
        <StatCard label="Total Units Sold" value={String(totalUnits)} icon={TrendingUp} />
        <StatCard label="Total Revenue" value={formatCurrency(String(totalRevenue))} icon={IndianRupee} />
      </div>

      {ranked.length === 0 ? (
        <EmptyState
          icon={Trophy}
          title="No sales yet"
          description="Once orders are completed, this page ranks every product by units sold."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface-sunken text-xs text-ink-muted">
              <tr>
                <th className="px-4 py-3 font-medium">#</th>
                <th className="px-4 py-3 font-medium">Product</th>
                <th className="px-4 py-3 font-medium">Category</th>
                <th className="px-4 py-3 font-medium">Artisan</th>
                <th className="px-4 py-3 font-medium">Units Sold</th>
                <th className="px-4 py-3 font-medium">Revenue</th>
                <th className="px-4 py-3 font-medium">Current Stock</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {ranked.map((row) => (
                <tr key={row.product.id}>
                  <td className="px-4 py-3 text-ink-muted">
                    {row.rank === 1 ? <Trophy size={16} className="text-warn" /> : row.rank}
                  </td>
                  <td className="px-4 py-3">
                    <Link href={`/products/${row.product.id}`} className="flex items-center gap-3 font-medium text-ink hover:text-brand">
                      <ProductAvatar src={row.product.imageUrl} alt={row.product.name} size={32} />
                      {row.product.name}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-ink-muted">{row.product.category?.name ?? "—"}</td>
                  <td className="px-4 py-3 text-ink-muted">
                    {row.product.artisan ? (
                      <Link href={`/artisans/${row.product.artisan.id}`} className="hover:text-brand">
                        {row.product.artisan.name}
                      </Link>
                    ) : "—"}
                  </td>
                  <td className="px-4 py-3 font-medium text-ink">{row.unitsSold}</td>
                  <td className="px-4 py-3 text-ink-muted">{formatCurrency(row.revenue)}</td>
                  <td className="px-4 py-3 text-ink-muted">{row.product.currentStock}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination
        basePath="/reports/product-performance"
        searchParams={params}
        page={page}
        totalPages={totalPages}
        totalCount={totalCount}
        pageSize={pageSize}
      />
    </div>
  );
}
