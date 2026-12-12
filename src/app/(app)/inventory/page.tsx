import Link from "next/link";
import { Boxes } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { getStockStatus, STOCK_STATUS_LABEL, STOCK_STATUS_TONE } from "@/lib/stock-status";
import { SpreadsheetExportButtons } from "@/components/ui/spreadsheet-export-buttons";
import { ProductAvatar } from "@/components/ui/product-avatar";
import { Pagination } from "@/components/ui/pagination";
import { getInventoryExportRows } from "@/lib/actions/product-export";

function typeLabel(type: string) {
  return type
    .toLowerCase()
    .split("_")
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const params = await searchParams;
  const { q } = params;
  const pageSize = 50;
  const requestedPage = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);
  const where = {
    status: "ACTIVE" as const,
    ...(q?.trim() ? { OR: [
      { name: { contains: q.trim(), mode: "insensitive" as const } },
      { sku: { contains: q.trim(), mode: "insensitive" as const } },
      { productCode: { contains: q.trim(), mode: "insensitive" as const } },
    ] } : {}),
  };
  const totalCount = await prisma.product.count({ where });
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const products = totalCount === 0 ? [] : await prisma.product.findMany({
    where,
    orderBy: [{ name: "asc" }, { id: "asc" }],
    skip: (page - 1) * pageSize,
    take: pageSize,
    select: {
      id: true, name: true, imageUrl: true, sku: true, categoryId: true,
      category: { select: { name: true } }, currentStock: true, minimumStock: true,
    },
  });
  return (
    <div>
      <PageHeader
        title="Inventory"
        description="A central view of current stock across every product."
        actions={<SpreadsheetExportButtons filename="inventory" getRows={() => getInventoryExportRows(q)} />}
      />

      <form className="mb-4">
        <input
          type="text"
          name="q"
          defaultValue={q}
          placeholder="Search by name, SKU, or product code…"
          className="w-full max-w-sm rounded-md border border-border bg-surface px-3.5 py-2.5 text-[15px] text-ink outline-none focus:border-brand md:w-80"
        />
      </form>

      {products.length === 0 ? (
        <EmptyState
          icon={Boxes}
          title="No products found"
          description={q ? "Try a different search." : "Add a product to see it here."}
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface-sunken text-xs text-ink-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Product</th>
                <th className="px-4 py-3 font-medium">SKU</th>
                <th className="px-4 py-3 font-medium">Category</th>
                <th className="px-4 py-3 font-medium">Current Stock</th>
                <th className="px-4 py-3 font-medium">Minimum</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {products.map((p) => {
                const status = getStockStatus(p.currentStock, p.minimumStock);
                return (
                  <tr key={p.id}>
                    <td className="px-4 py-3">
                      <Link href={`/products/${p.id}`} className="flex items-center gap-3 font-medium text-ink hover:text-brand">
                        <ProductAvatar src={p.imageUrl} alt={p.name} size={32} />
                        {p.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-ink-muted">{p.sku || "—"}</td>
                    <td className="px-4 py-3 text-ink-muted">{p.category?.name || "—"}</td>
                    <td className="px-4 py-3 font-medium text-ink">{p.currentStock}</td>
                    <td className="px-4 py-3 text-ink-muted">{p.minimumStock}</td>
                    <td className="px-4 py-3">
                      <StatusBadge
                        label={STOCK_STATUS_LABEL[status]}
                        tone={STOCK_STATUS_TONE[status]}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Pagination basePath="/inventory" searchParams={params} page={page} totalPages={totalPages} totalCount={totalCount} pageSize={pageSize} />
    </div>
  );
}