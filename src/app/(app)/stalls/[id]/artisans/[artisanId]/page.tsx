import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, IndianRupee, ShoppingBag, Package, Receipt, TrendingUp, Store } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/ui/card";
import { StatCard } from "@/components/ui/stat-card";
import { EmptyState } from "@/components/ui/empty-state";
import { formatCurrency } from "@/lib/utils";

// artisanId in the URL is either a real artisan id or the literal "unassigned"
// (products sold at this stall that have no artisan).
export default async function StallArtisanProductsPage({
  params,
}: {
  params: Promise<{ id: string; artisanId: string }>;
}) {
  const { id, artisanId } = await params;
  const unassigned = artisanId === "unassigned";

  const stall = await prisma.stall.findUnique({ where: { id }, select: { id: true, name: true, stallCode: true } });
  if (!stall) notFound();

  const artisan = unassigned
    ? null
    : await prisma.artisan.findUnique({ where: { id: artisanId }, select: { id: true, name: true, code: true } });
  if (!unassigned && !artisan) notFound();

  const orders = await prisma.order.findMany({
    where: { stallId: id, status: "COMPLETED" },
    orderBy: { orderDate: "desc" },
    select: {
      id: true,
      orderNumber: true,
      orderDate: true,
      subtotal: true,
      discount: true,
      items: {
        select: {
          productId: true,
          productNameSnapshot: true,
          skuSnapshot: true,
          quantity: true,
          total: true,
          product: { select: { costPrice: true, artisanId: true } },
        },
      },
    },
  });

  type Row = { key: string; productId: string | null; name: string; sku: string | null; units: number; revenue: number; cost: number; costKnownRevenue: number };
  const byProduct = new Map<string, Row>();
  const orderRows: { id: string; orderNumber: string; orderDate: Date; units: number; revenue: number }[] = [];
  let revenue = 0;
  let units = 0;
  let cost = 0;
  let costKnownRevenue = 0;

  for (const o of orders) {
    const subtotal = Number(o.subtotal);
    const orderDiscount = Number(o.discount);
    let orderUnits = 0;
    let orderRevenue = 0;

    for (const i of o.items) {
      const itemArtisanId = i.product?.artisanId ?? null;
      const belongs = unassigned ? itemArtisanId === null : itemArtisanId === artisanId;
      if (!belongs) continue;

      // Same discount split as the stall page, so totals match the artisan-wise table.
      const lineTotal = Number(i.total);
      const share = subtotal > 0 ? (lineTotal / subtotal) * orderDiscount : 0;
      const net = lineTotal - share;

      const key = i.productId ?? i.productNameSnapshot;
      const cur =
        byProduct.get(key) ??
        { key, productId: i.productId, name: i.productNameSnapshot, sku: i.skuSnapshot, units: 0, revenue: 0, cost: 0, costKnownRevenue: 0 };
      cur.units += i.quantity;
      cur.revenue += net;
      const c = i.product?.costPrice;
      if (c != null) {
        cur.cost += Number(c) * i.quantity;
        cur.costKnownRevenue += net;
      }
      byProduct.set(key, cur);

      units += i.quantity;
      revenue += net;
      orderUnits += i.quantity;
      orderRevenue += net;
      if (c != null) {
        cost += Number(c) * i.quantity;
        costKnownRevenue += net;
      }
    }
    if (orderUnits > 0) {
      orderRows.push({ id: o.id, orderNumber: o.orderNumber, orderDate: o.orderDate, units: orderUnits, revenue: orderRevenue });
    }
  }

  const products = [...byProduct.values()].sort((a, b) => b.revenue - a.revenue);
  const estProfit = costKnownRevenue - cost;
  const title = artisan ? artisan.name : "No artisan assigned";

  return (
    <div>
      <Link href={`/stalls/${stall.id}`} className="mb-3 inline-flex items-center gap-1 text-sm text-ink-muted hover:text-ink">
        <ArrowLeft size={14} /> Back to {stall.name}
      </Link>

      <PageHeader
        title={title}
        description={`${stall.name} · ${stall.stallCode}${artisan ? " · " + artisan.code : ""}`}
        actions={
          artisan ? (
            <Link
              href={`/artisans/${artisan.id}`}
              className="flex items-center gap-2 rounded-md border border-border bg-surface px-4 py-2.5 text-sm font-medium text-ink hover:bg-surface-sunken"
            >
              Artisan profile
            </Link>
          ) : undefined
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Revenue at this Stall" value={formatCurrency(revenue)} icon={IndianRupee} tone="good" />
        <StatCard label="Units Sold" value={String(units)} icon={ShoppingBag} />
        <StatCard label="Products Sold" value={String(products.length)} icon={Package} />
        <StatCard
          label="Est. Profit"
          value={costKnownRevenue > 0 ? formatCurrency(estProfit) : "—"}
          icon={TrendingUp}
          tone={estProfit < 0 ? "bad" : "good"}
        />
      </div>

      {products.length === 0 ? (
        <EmptyState
          icon={Store}
          title="Nothing sold yet"
          description="No completed sales of these products at this stall."
        />
      ) : (
        <>
          <h2 className="mb-3 text-[15px] font-medium text-ink">Products Sold</h2>
          <div className="mb-6 overflow-x-auto rounded-lg border border-border bg-surface">
            <table className="w-full text-left text-sm">
              <thead className="bg-surface-sunken text-xs text-ink-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">#</th>
                  <th className="px-4 py-3 font-medium">Product</th>
                  <th className="px-4 py-3 font-medium">Units Sold</th>
                  <th className="px-4 py-3 font-medium">Avg Price / Unit</th>
                  <th className="px-4 py-3 font-medium">Share</th>
                  <th className="px-4 py-3 font-medium">Est. Profit</th>
                  <th className="px-4 py-3 font-medium text-right">Revenue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {products.map((p, idx) => (
                  <tr key={p.key}>
                    <td className="px-4 py-3 text-ink-faint">{idx + 1}</td>
                    <td className="px-4 py-3">
                      {p.productId ? (
                        <Link href={`/products/${p.productId}`} className="font-medium text-ink hover:text-brand">
                          {p.name}
                        </Link>
                      ) : (
                        <span className="font-medium text-ink">{p.name}</span>
                      )}
                      {p.sku && <span className="ml-2 text-xs text-ink-faint">{p.sku}</span>}
                    </td>
                    <td className="px-4 py-3 text-ink-muted">{p.units}</td>
                    <td className="px-4 py-3 text-ink-muted">{formatCurrency(p.units ? p.revenue / p.units : 0)}</td>
                    <td className="px-4 py-3 text-ink-muted">
                      {revenue > 0 ? `${((p.revenue / revenue) * 100).toFixed(1)}%` : "—"}
                    </td>
                    <td className="px-4 py-3 text-ink-muted">
                      {p.costKnownRevenue > 0 ? formatCurrency(p.costKnownRevenue - p.cost) : "—"}
                    </td>
                    <td className="px-4 py-3 text-right font-medium text-ink">{formatCurrency(p.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h2 className="mb-3 text-[15px] font-medium text-ink">Orders Containing These Products</h2>
          <div className="overflow-x-auto rounded-lg border border-border bg-surface">
            <table className="w-full text-left text-sm">
              <thead className="bg-surface-sunken text-xs text-ink-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Order</th>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Units</th>
                  <th className="px-4 py-3 font-medium text-right">Revenue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {orderRows.slice(0, 25).map((o) => (
                  <tr key={o.id}>
                    <td className="px-4 py-3">
                      <Link href={`/orders/${o.id}`} className="font-medium text-ink hover:text-brand">
                        {o.orderNumber}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-ink-muted">
                      {o.orderDate.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                    </td>
                    <td className="px-4 py-3 text-ink-muted">{o.units}</td>
                    <td className="px-4 py-3 text-right text-ink-muted">{formatCurrency(o.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {orderRows.length > 25 && (
            <p className="mt-2 text-xs text-ink-faint">Showing the latest 25 of {orderRows.length} orders.</p>
          )}
        </>
      )}
    </div>
  );
}