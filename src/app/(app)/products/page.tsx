import Link from "next/link";
import { Prisma } from "@prisma/client";
import { Plus, Package } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatCurrency } from "@/lib/utils";
import { getStockStatus, STOCK_STATUS_LABEL, STOCK_STATUS_TONE } from "@/lib/stock-status";
import { ProductImport } from "@/components/products/product-import";
import { SpreadsheetExportButtons } from "@/components/ui/spreadsheet-export-buttons";
import { ProductAvatar } from "@/components/ui/product-avatar";
import { Pagination } from "@/components/ui/pagination";
import { getProductExportRows } from "@/lib/actions/product-export";

// Raises the serverless function time limit on Vercel for actions invoked
// from this page (like product import) past the platform default, as a
// safety margin on top of batching the import into a fixed number of
// DB calls. Harmless locally / on other hosts — they ignore this export.
export const maxDuration = 60;

const PRODUCT_TYPES = ["FINISHED_PRODUCT", "RAW_MATERIAL", "COMPONENT"] as const;
type ProductListRow = Prisma.ProductGetPayload<{ include: { category: { select: { name: true } } } }>;

function typeLabel(type: string) {
  return type
    .toLowerCase()
    .split("_")
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" ");
}

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    category?: string;
    type?: string;
    stockStatus?: string;
    status?: string;
    page?: string;
  }>;
}) {
  const params = await searchParams;
  const { q, category, type, stockStatus, status } = params;
  const pageSize = 50;
  const requestedPage = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);
  const where = {
    status: status === "ARCHIVED" ? "ARCHIVED" as const : status === "ALL" ? undefined : "ACTIVE" as const,
    ...(category ? { categoryId: category } : {}),
    ...(type && PRODUCT_TYPES.includes(type as (typeof PRODUCT_TYPES)[number]) ? { productType: type as (typeof PRODUCT_TYPES)[number] } : {}),
    ...(q?.trim() ? { OR: [
      { name: { contains: q.trim(), mode: "insensitive" as const } },
      { sku: { contains: q.trim(), mode: "insensitive" as const } },
      { productCode: { contains: q.trim(), mode: "insensitive" as const } },
    ] } : {}),
  };
  const validStockStatus = ["IN_STOCK", "LOW_STOCK", "OUT_OF_STOCK"].includes(stockStatus ?? "");
  const [categories, initialCount] = await Promise.all([
    prisma.category.findMany({
      where: { status: "ACTIVE" },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    validStockStatus
      ? Promise.resolve(null)
      : prisma.product.count({ where }),
  ]);

  let totalCount = initialCount ?? 0;
  let totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  let page = Math.min(requestedPage, totalPages);
  let products: ProductListRow[] = [];

  if (validStockStatus) {
    // Apply stock status together with the active product filters in SQL.
    // This avoids materializing every matching product ID in the Node process.
    const clauses: Prisma.Sql[] = [];
    const effectiveStatus = status === "ARCHIVED" ? "ARCHIVED" : status === "ALL" ? null : "ACTIVE";
    if (effectiveStatus) clauses.push(Prisma.sql`p.status::text = ${effectiveStatus}`);
    if (category) clauses.push(Prisma.sql`p."categoryId" = ${category}`);
    if (type && PRODUCT_TYPES.includes(type as (typeof PRODUCT_TYPES)[number])) {
      clauses.push(Prisma.sql`p."productType"::text = ${type}`);
    }
    if (q?.trim()) {
      const search = `%${q.trim()}%`;
      clauses.push(Prisma.sql`(
        p.name ILIKE ${search}
        OR COALESCE(p.sku, '') ILIKE ${search}
        OR p."productCode" ILIKE ${search}
      )`);
    }
    if (stockStatus === "OUT_OF_STOCK") clauses.push(Prisma.sql`p."currentStock" = 0`);
    if (stockStatus === "LOW_STOCK") {
      clauses.push(Prisma.sql`p."currentStock" > 0 AND p."currentStock" <= p."minimumStock"`);
    }
    if (stockStatus === "IN_STOCK") {
      clauses.push(Prisma.sql`p."currentStock" > p."minimumStock"`);
    }
    const sqlWhere = Prisma.join(clauses, " AND ");
    const [countRows] = await Promise.all([
      prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
        SELECT COUNT(*)::bigint AS count FROM products p WHERE ${sqlWhere}
      `),
    ]);
    totalCount = Number(countRows[0]?.count ?? 0);
    totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
    page = Math.min(requestedPage, totalPages);

    const pageRows = totalCount === 0 ? [] : await prisma.$queryRaw<Array<{ id: string }>>(Prisma.sql`
      SELECT p.id
      FROM products p
      WHERE ${sqlWhere}
      ORDER BY p."createdAt" DESC, p.id ASC
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
    `);
    products = pageRows.length ? await prisma.product.findMany({
      where: { id: { in: pageRows.map((row) => row.id) } },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      include: { category: { select: { name: true } } },
    }) : [];
  } else {
    products = totalCount === 0 ? [] : await prisma.product.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: { category: { select: { name: true } } },
    });
  }
  return (
    <div>
      <PageHeader
        title="Products"
        description="Add, edit, search, and organize every product Softoi sells."
        actions={
          <>
            <ProductImport categories={categories.map((category) => ({ id: category.id, name: category.name }))} />
            <SpreadsheetExportButtons
              filename="products"
              getRows={getProductExportRows.bind(null, { q, category, type, stockStatus, status })}
            />
            <Link
              href="/products/new"
              className="flex items-center gap-2 rounded-md bg-brand px-4 py-2.5 text-sm font-medium text-white hover:opacity-90"
            >
              <Plus size={16} /> Add Product
            </Link>
          </>
        }
      />

      <form className="mb-4 flex flex-wrap gap-2">
        <input
          type="text"
          name="q"
          defaultValue={q}
          placeholder="Search name, SKU, or code…"
          className="rounded-md border border-border bg-surface px-3.5 py-2.5 text-sm text-ink outline-none focus:border-brand"
        />
        <select
          name="category"
          defaultValue={category ?? ""}
          className="rounded-md border border-border bg-surface px-3.5 py-2.5 text-sm text-ink outline-none focus:border-brand"
        >
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          name="type"
          defaultValue={type ?? ""}
          className="rounded-md border border-border bg-surface px-3.5 py-2.5 text-sm text-ink outline-none focus:border-brand"
        >
          <option value="">All types</option>
          {PRODUCT_TYPES.map((t) => (
            <option key={t} value={t}>
              {typeLabel(t)}
            </option>
          ))}
        </select>
        <select
          name="stockStatus"
          defaultValue={stockStatus ?? ""}
          className="rounded-md border border-border bg-surface px-3.5 py-2.5 text-sm text-ink outline-none focus:border-brand"
        >
          <option value="">All stock statuses</option>
          <option value="IN_STOCK">In stock</option>
          <option value="LOW_STOCK">Low stock</option>
          <option value="OUT_OF_STOCK">Out of stock</option>
        </select>
        <select
          name="status"
          defaultValue={status ?? ""}
          className="rounded-md border border-border bg-surface px-3.5 py-2.5 text-sm text-ink outline-none focus:border-brand"
        >
          <option value="">Active only</option>
          <option value="ARCHIVED">Archived only</option>
          <option value="ALL">All</option>
        </select>
        <button
          type="submit"
          className="rounded-md border border-border bg-surface px-4 py-2.5 text-sm font-medium text-ink hover:bg-surface-sunken"
        >
          Filter
        </button>
      </form>

      {products.length === 0 ? (
        <EmptyState
          icon={Package}
          title="No products found"
          description="Try a different search or filter, or add your first product."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-surface">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface-sunken text-xs text-ink-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Product</th>
                <th className="px-4 py-3 font-medium">Code</th>
                <th className="px-4 py-3 font-medium">SKU</th>
                <th className="px-4 py-3 font-medium">Category</th>
                <th className="px-4 py-3 font-medium">Type</th>
                <th className="px-4 py-3 font-medium">Stock</th>
                <th className="px-4 py-3 font-medium">Price</th>
                <th className="px-4 py-3 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {products.map((p) => {
                const stockStatusValue = getStockStatus(p.currentStock, p.minimumStock);
                return (
                  <tr key={p.id}>
                    <td className="px-4 py-3">
                      <Link href={`/products/${p.id}`} className="flex items-center gap-3 font-medium text-ink hover:text-brand">
                        <ProductAvatar src={p.imageUrl} alt={p.name} size={32} />
                        {p.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-ink-muted">{p.productCode}</td>
                    <td className="px-4 py-3 text-ink-muted">{p.sku || "—"}</td>
                    <td className="px-4 py-3 text-ink-muted">{p.category?.name || "—"}</td>
                    <td className="px-4 py-3 text-ink-muted">{typeLabel(p.productType)}</td>
                    <td className="px-4 py-3">
                      <StatusBadge
                        label={`${p.currentStock} · ${STOCK_STATUS_LABEL[stockStatusValue]}`}
                        tone={STOCK_STATUS_TONE[stockStatusValue]}
                      />
                    </td>
                    <td className="px-4 py-3 text-ink-muted">
                      {p.sellingPrice ? formatCurrency(p.sellingPrice.toString()) : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge
                        label={p.status === "ACTIVE" ? "Active" : "Archived"}
                        tone={p.status === "ACTIVE" ? "good" : "neutral"}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Pagination basePath="/products" searchParams={params} page={page} totalPages={totalPages} totalCount={totalCount} pageSize={pageSize} />
    </div>
  );
}