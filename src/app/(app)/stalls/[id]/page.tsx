import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil, IndianRupee, ClipboardList, ShoppingBag, Receipt, Tag, TrendingUp, Trophy, Ban, Store } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/ui/card";
import { StatCard } from "@/components/ui/stat-card";
import { StatusBadge } from "@/components/ui/status-badge";
import { EmptyState } from "@/components/ui/empty-state";
import { formatCurrency } from "@/lib/utils";

const STALL_TONE = {
  UPCOMING: "neutral",
  ACTIVE: "good",
  COMPLETED: "neutral",
  CANCELLED: "bad",
} as const;

const ORDER_TONE = {
  DRAFT: "neutral",
  COMPLETED: "good",
  CANCELLED: "bad",
  REFUNDED: "warn",
} as const;

function label(v: string) {
  return v.toLowerCase().split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
}

export default async function StallDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const stall = await prisma.stall.findUnique({ where: { id } });
  if (!stall) notFound();

  const orders = await prisma.order.findMany({
    where: { stallId: id },
    orderBy: { orderDate: "desc" },
    include: {
      customer: { select: { name: true } },
      items: {
        select: {
          productId: true,
          productNameSnapshot: true,
          quantity: true,
          total: true,
          product: {
            select: {
              costPrice: true,
              artisan: { select: { id: true, name: true, code: true } },
            },
          },
        },
      },
    },
  });

  // Same rule used everywhere else in the app: only COMPLETED orders count as sales.
  const completed = orders.filter((o) => o.status === "COMPLETED");
  const cancelledCount = orders.filter((o) => o.status === "CANCELLED" || o.status === "REFUNDED").length;

  const revenue = completed.reduce((s, o) => s + Number(o.total), 0);
  const discounts = completed.reduce((s, o) => s + Number(o.discount), 0);
  const avgOrder = completed.length ? revenue / completed.length : 0;
  const unitsSold = completed.reduce((s, o) => s + o.items.reduce((n, i) => n + i.quantity, 0), 0);

  // Estimated profit uses each product's CURRENT cost price (orders don't snapshot cost),
  // so lines whose product has no cost price set are left out and flagged.
  let costTotal = 0;
  let revenueWithCost = 0;
  let linesMissingCost = 0;
  for (const o of completed) {
    for (const i of o.items) {
      const cost = i.product?.costPrice;
      if (cost == null) {
        linesMissingCost += 1;
        continue;
      }
      costTotal += Number(cost) * i.quantity;
      revenueWithCost += Number(i.total);
    }
  }
  const estProfit = revenueWithCost - costTotal;

  // Payment method split
  const byMethod = new Map<string, { count: number; total: number }>();
  for (const o of completed) {
    const key = o.paymentMethod ?? "UNSPECIFIED";
    const cur = byMethod.get(key) ?? { count: 0, total: 0 };
    cur.count += 1;
    cur.total += Number(o.total);
    byMethod.set(key, cur);
  }
  const methodRows = [...byMethod.entries()].sort((a, b) => b[1].total - a[1].total);

  // Artisan-wise revenue. Order-level discounts aren't stored on items, so each order's
  // discount is shared across its lines in proportion to line value. That way the artisan
  // revenues add up to the stall's Revenue figure above.
  const byArtisan = new Map<
    string,
    { id: string | null; name: string; code: string | null; units: number; revenue: number; products: Set<string> }
  >();
  for (const o of completed) {
    const subtotal = Number(o.subtotal);
    const orderDiscount = Number(o.discount);
    for (const i of o.items) {
      const lineTotal = Number(i.total);
      const share = subtotal > 0 ? (lineTotal / subtotal) * orderDiscount : 0;
      const a = i.product?.artisan;
      const key = a?.id ?? "UNASSIGNED";
      const cur =
        byArtisan.get(key) ??
        { id: a?.id ?? null, name: a?.name ?? "No artisan assigned", code: a?.code ?? null, units: 0, revenue: 0, products: new Set<string>() };
      cur.units += i.quantity;
      cur.revenue += lineTotal - share;
      cur.products.add(i.productId ?? i.productNameSnapshot);
      byArtisan.set(key, cur);
    }
  }
  const artisanRows = [...byArtisan.values()].sort((a, b) => b.revenue - a.revenue);

  // Top products
  const byProduct = new Map<string, { name: string; units: number; sales: number }>();
  for (const o of completed) {
    for (const i of o.items) {
      const key = i.productId ?? i.productNameSnapshot;
      const cur = byProduct.get(key) ?? { name: i.productNameSnapshot, units: 0, sales: 0 };
      cur.units += i.quantity;
      cur.sales += Number(i.total);
      byProduct.set(key, cur);
    }
  }
  const topProducts = [...byProduct.entries()].sort((a, b) => b[1].units - a[1].units);

  // Daily sales (useful for multi-day events)
  const byDay = new Map<string, { orders: number; total: number }>();
  for (const o of completed) {
    const day = o.orderDate.toLocaleDateString("en-IN", { dateStyle: "medium" });
    const cur = byDay.get(day) ?? { orders: 0, total: 0 };
    cur.orders += 1;
    cur.total += Number(o.total);
    byDay.set(day, cur);
  }
  const dayRows = [...byDay.entries()];

  const recent = orders.slice(0, 15);

  return (
    <div>
      <PageHeader
        title={stall.name}
        description={`${stall.stallCode}${[stall.mallName, stall.eventName].filter(Boolean).length ? " · " + [stall.mallName, stall.eventName].filter(Boolean).join(" · ") : ""}`}
        actions={
          <Link
            href={`/stalls/${stall.id}/edit`}
            className="flex items-center gap-2 rounded-md border border-border bg-surface px-4 py-2.5 text-sm font-medium text-ink hover:bg-surface-sunken"
          >
            <Pencil size={16} /> Edit
          </Link>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <StatusBadge label={label(stall.status)} tone={STALL_TONE[stall.status]} />
        {stall.location && <span className="text-sm text-ink-muted">{stall.location}</span>}
        {stall.startDate && (
          <span className="text-sm text-ink-muted">
            {stall.startDate.toLocaleDateString("en-IN", { dateStyle: "medium" })}
            {stall.endDate ? ` – ${stall.endDate.toLocaleDateString("en-IN", { dateStyle: "medium" })}` : ""}
          </span>
        )}
      </div>

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Revenue" value={formatCurrency(revenue)} icon={IndianRupee} tone="good" />
        <StatCard label="Completed Orders" value={String(completed.length)} icon={ClipboardList} />
        <StatCard label="Units Sold" value={String(unitsSold)} icon={ShoppingBag} />
        <StatCard label="Avg Order Value" value={formatCurrency(avgOrder)} icon={Receipt} />
        <StatCard label="Discounts Given" value={formatCurrency(discounts)} icon={Tag} tone="warn" />
        <StatCard
          label="Est. Profit"
          value={revenueWithCost > 0 ? formatCurrency(estProfit) : "—"}
          icon={TrendingUp}
          tone={estProfit < 0 ? "bad" : "good"}
        />
        <StatCard label="Cancelled / Refunded" value={String(cancelledCount)} icon={Ban} tone={cancelledCount ? "bad" : "default"} />
        <StatCard label="Products Sold" value={String(topProducts.length)} icon={Trophy} />
      </div>

      {linesMissingCost > 0 && (
        <p className="mb-6 text-xs text-ink-faint">
          Est. Profit uses each product&apos;s current cost price. {linesMissingCost} sold line
          {linesMissingCost === 1 ? " has" : "s have"} no cost price set and {linesMissingCost === 1 ? "is" : "are"} left out.
        </p>
      )}

      {stall.notes && (
        <div className="mb-6 rounded-lg border border-border bg-surface p-4">
          <p className="text-xs font-medium text-ink-muted">Notes</p>
          <p className="mt-1 text-sm text-ink">{stall.notes}</p>
        </div>
      )}

      {completed.length === 0 ? (
        <EmptyState
          icon={Store}
          title="No completed sales yet"
          description="Select this stall at checkout in the POS and its sales will show up here."
        />
      ) : (
        <>
          <div className="mb-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
            <section>
              <h2 className="mb-3 text-[15px] font-medium text-ink">Payment Methods</h2>
              <div className="overflow-hidden rounded-lg border border-border bg-surface">
                <table className="w-full text-left text-sm">
                  <thead className="bg-surface-sunken text-xs text-ink-muted">
                    <tr>
                      <th className="px-4 py-3 font-medium">Method</th>
                      <th className="px-4 py-3 font-medium">Orders</th>
                      <th className="px-4 py-3 font-medium text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {methodRows.map(([m, v]) => (
                      <tr key={m}>
                        <td className="px-4 py-3 text-ink">{label(m)}</td>
                        <td className="px-4 py-3 text-ink-muted">{v.count}</td>
                        <td className="px-4 py-3 text-right text-ink-muted">{formatCurrency(v.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section>
              <h2 className="mb-3 text-[15px] font-medium text-ink">Sales by Day</h2>
              <div className="overflow-hidden rounded-lg border border-border bg-surface">
                <table className="w-full text-left text-sm">
                  <thead className="bg-surface-sunken text-xs text-ink-muted">
                    <tr>
                      <th className="px-4 py-3 font-medium">Date</th>
                      <th className="px-4 py-3 font-medium">Orders</th>
                      <th className="px-4 py-3 font-medium text-right">Revenue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {dayRows.map(([d, v]) => (
                      <tr key={d}>
                        <td className="px-4 py-3 text-ink">{d}</td>
                        <td className="px-4 py-3 text-ink-muted">{v.orders}</td>
                        <td className="px-4 py-3 text-right text-ink-muted">{formatCurrency(v.total)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          <h2 className="mb-3 text-[15px] font-medium text-ink">Artisan-wise Revenue</h2>
          <div className="mb-6 overflow-x-auto rounded-lg border border-border bg-surface">
            <table className="w-full text-left text-sm">
              <thead className="bg-surface-sunken text-xs text-ink-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Artisan</th>
                  <th className="px-4 py-3 font-medium">Products</th>
                  <th className="px-4 py-3 font-medium">Units Sold</th>
                  <th className="px-4 py-3 font-medium">Share</th>
                  <th className="px-4 py-3 font-medium text-right">Revenue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {artisanRows.map((a) => (
                  <tr key={a.id ?? "unassigned"}>
                    <td className="px-4 py-3">
                      {a.id ? (
                        <Link href={`/artisans/${a.id}`} className="font-medium text-ink hover:text-brand">
                          {a.name}
                        </Link>
                      ) : (
                        <span className="font-medium text-ink-muted">{a.name}</span>
                      )}
                      {a.code && <span className="ml-2 text-xs text-ink-faint">{a.code}</span>}
                    </td>
                    <td className="px-4 py-3 text-ink-muted">{a.products.size}</td>
                    <td className="px-4 py-3 text-ink-muted">{a.units}</td>
                    <td className="px-4 py-3 text-ink-muted">
                      {revenue > 0 ? `${((a.revenue / revenue) * 100).toFixed(1)}%` : "—"}
                    </td>
                    <td className="px-4 py-3 text-right font-medium text-ink">{formatCurrency(a.revenue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h2 className="mb-3 text-[15px] font-medium text-ink">Products Sold at this Stall</h2>
          <div className="mb-6 overflow-x-auto rounded-lg border border-border bg-surface">
            <table className="w-full text-left text-sm">
              <thead className="bg-surface-sunken text-xs text-ink-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">#</th>
                  <th className="px-4 py-3 font-medium">Product</th>
                  <th className="px-4 py-3 font-medium">Units Sold</th>
                  <th className="px-4 py-3 font-medium text-right">Sales</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {topProducts.map(([key, p], idx) => (
                  <tr key={key}>
                    <td className="px-4 py-3 text-ink-faint">{idx + 1}</td>
                    <td className="px-4 py-3 font-medium text-ink">{p.name}</td>
                    <td className="px-4 py-3 text-ink-muted">{p.units}</td>
                    <td className="px-4 py-3 text-right text-ink-muted">{formatCurrency(p.sales)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {recent.length > 0 && (
        <>
          <h2 className="mb-3 text-[15px] font-medium text-ink">Recent Orders</h2>
          <div className="overflow-x-auto rounded-lg border border-border bg-surface">
            <table className="w-full text-left text-sm">
              <thead className="bg-surface-sunken text-xs text-ink-muted">
                <tr>
                  <th className="px-4 py-3 font-medium">Order</th>
                  <th className="px-4 py-3 font-medium">Customer</th>
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {recent.map((o) => (
                  <tr key={o.id}>
                    <td className="px-4 py-3">
                      <Link href={`/orders/${o.id}`} className="font-medium text-ink hover:text-brand">
                        {o.orderNumber}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-ink-muted">{o.customer?.name ?? "Walk-in"}</td>
                    <td className="px-4 py-3 text-ink-muted">
                      {o.orderDate.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge label={label(o.status)} tone={ORDER_TONE[o.status]} />
                    </td>
                    <td className="px-4 py-3 text-right text-ink-muted">{formatCurrency(Number(o.total))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}