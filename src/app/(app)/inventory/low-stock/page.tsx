import Link from "next/link";
import { Prisma } from "@prisma/client";
import { AlertTriangle, ArrowDownToLine } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { ProductAvatar } from "@/components/ui/product-avatar";
import { SpreadsheetExportButtons } from "@/components/ui/spreadsheet-export-buttons";
import { Pagination } from "@/components/ui/pagination";
import { getLowStockExportRows } from "@/lib/actions/product-export";

export default async function LowStockPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const params = await searchParams;
  const pageSize = 50;
  const requestedPage = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);
  const countRows = await prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
    SELECT COUNT(*)::bigint AS count
    FROM products
    WHERE status::text = 'ACTIVE'
      AND "currentStock" <= "minimumStock"
  `);
  const totalCount = Number(countRows[0]?.count ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const pageRows = totalCount ? await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id
    FROM products
    WHERE status::text = 'ACTIVE'
      AND "currentStock" <= "minimumStock"
    ORDER BY "currentStock" ASC, name ASC, id ASC
    LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
  `) : [];
  const lowStock = pageRows.length ? await prisma.product.findMany({
    where: { id: { in: pageRows.map((row) => row.id) } },
    orderBy: [{ currentStock: "asc" }, { name: "asc" }, { id: "asc" }],
    select: {
      id: true,
      productCode: true,
      name: true,
      imageUrl: true,
      sku: true,
      currentStock: true,
      minimumStock: true,
    },
  }) : [];

  return (
    <div>
      <PageHeader
        title="Low Stock"
        description="Products at or below their minimum stock level."
        actions={
          <SpreadsheetExportButtons
            filename="low-stock"
            getRows={getLowStockExportRows}
          />
        }
      />

      {lowStock.length === 0 ? (
        <EmptyState
          icon={AlertTriangle}
          title="Nothing is running low"
          description="Every active product is above its minimum stock level."
        />
      ) : (
        <div className="overflow-hidden rounded-lg border border-border bg-surface">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface-sunken text-xs text-ink-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Product</th>
                <th className="px-4 py-3 font-medium">Current Stock</th>
                <th className="px-4 py-3 font-medium">Minimum</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {lowStock.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-3">
                    <Link href={`/products/${p.id}`} className="flex items-center gap-3 font-medium text-ink hover:text-brand">
                      <ProductAvatar src={p.imageUrl} alt={p.name} size={32} />
                      {p.name}
                    </Link>
                  </td>
                  <td className="px-4 py-3 font-medium text-ink">{p.currentStock}</td>
                  <td className="px-4 py-3 text-ink-muted">{p.minimumStock}</td>
                  <td className="px-4 py-3">
                    <StatusBadge
                      label={p.currentStock === 0 ? "Out of stock" : "Low stock"}
                      tone={p.currentStock === 0 ? "bad" : "warn"}
                    />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href="/inventory/stock-in"
                      className="inline-flex items-center gap-1.5 text-sm font-medium text-brand hover:underline"
                    >
                      <ArrowDownToLine size={14} /> Add Stock
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination
        basePath="/inventory/low-stock"
        searchParams={params}
        page={page}
        totalPages={totalPages}
        totalCount={totalCount}
        pageSize={pageSize}
      />
    </div>
  );
}
