import Link from "next/link";
import {
  Package,
  Boxes,
  AlertTriangle,
  XCircle,
  Wallet,
  Receipt,
  PlusCircle,
  ArrowDownToLine,
  ArrowUpFromLine,
  SlidersHorizontal,
  ShoppingCart,
  TrendingUp,
  BadgePercent,
  IndianRupee,
  Coins,
} from "lucide-react";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/ui/card";
import { StatCard } from "@/components/ui/stat-card";
import { formatCurrency } from "@/lib/utils";

async function getDashboardData() {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  const [
    productStatsRows,
    lowStockProducts,
    recentMovements,
    todaysOrdersAgg,
    completedOrdersAgg,
    itemDiscountAgg,
    completedOrderCostRows,
  ] = await Promise.all([
    prisma.$queryRaw<Array<{
      totalProducts: number;
      totalUnits: number;
      lowStockCount: number;
      outOfStockCount: number;
      inventoryValue: number;
    }>>`
      SELECT
        COUNT(*)::int AS "totalProducts",
        COALESCE(SUM("currentStock"), 0)::int AS "totalUnits",
        COUNT(*) FILTER (
          WHERE "currentStock" > 0 AND "currentStock" <= "minimumStock"
        )::int AS "lowStockCount",
        COUNT(*) FILTER (WHERE "currentStock" = 0)::int AS "outOfStockCount",
        COALESCE(SUM(COALESCE("costPrice", 0) * "currentStock"), 0)::double precision AS "inventoryValue"
      FROM "products"
      WHERE "status" = 'ACTIVE'
    `,
    prisma.product.findMany({
      where: {
        status: "ACTIVE",
        currentStock: { gt: 0 },
        // The SQL aggregate above counts low-stock rows; this small query
        // fetches only the five rows displayed on the dashboard.
        NOT: undefined,
      },
      select: { id: true, name: true, currentStock: true, minimumStock: true },
      orderBy: [{ currentStock: "asc" }, { name: "asc" }],
      take: 5,
    }).then((rows) => rows.filter((p) => p.currentStock <= p.minimumStock)),
    prisma.stockMovement.findMany({
      take: 6,
      orderBy: { movementDate: "desc" },
      include: { product: { select: { name: true } } },
    }),
    prisma.order.aggregate({
      where: { orderDate: { gte: startOfToday }, status: "COMPLETED" },
      _sum: { total: true },
      _count: { _all: true },
    }),
    prisma.order.aggregate({
      where: { status: "COMPLETED" },
      _sum: { total: true, discount: true },
    }),
    prisma.orderItem.aggregate({
      where: { order: { status: "COMPLETED" } },
      _sum: { discount: true },
    }),
    prisma.$queryRaw<Array<{ totalCost: unknown }>>`
      SELECT COALESCE(SUM(oi."quantity" * COALESCE(p."costPrice", 0)), 0) AS "totalCost"
      FROM "order_items" AS oi
      INNER JOIN "orders" AS o ON o."id" = oi."orderId"
      LEFT JOIN "products" AS p ON p."id" = oi."productId"
      WHERE o."status" = 'COMPLETED'
    `,
  ]);

  const productStats = productStatsRows[0];
  const todaysSales = Number(todaysOrdersAgg._sum.total ?? 0);
  const todaysOrdersCount = todaysOrdersAgg._count._all;

  const netSales = Number(completedOrdersAgg._sum.total ?? 0);
  const orderLevelDiscount = Number(completedOrdersAgg._sum.discount ?? 0);
  const itemLevelDiscount = Number(itemDiscountAgg._sum.discount ?? 0);
  const netDiscount = orderLevelDiscount + itemLevelDiscount;
  const netCostPrice = Number(completedOrderCostRows[0]?.totalCost ?? 0);
  const netProfit = netSales - netCostPrice;

  return {
    totalProducts: productStats?.totalProducts ?? 0,
    totalUnits: productStats?.totalUnits ?? 0,
    lowStockCount: productStats?.lowStockCount ?? 0,
    outOfStockCount: productStats?.outOfStockCount ?? 0,
    inventoryValue: productStats?.inventoryValue ?? 0,
    lowStockProducts: lowStockProducts.filter((p) => p.currentStock <= p.minimumStock),
    recentMovements,
    todaysOrdersCount,
    todaysSales,
    netSales,
    netDiscount,
    netCostPrice,
    netProfit,
  };
}

const quickActions = [
  { label: "Add Product", href: "/products/new", icon: PlusCircle },
  { label: "Stock In", href: "/inventory/stock-in", icon: ArrowDownToLine },
  { label: "Stock Out", href: "/inventory/stock-out", icon: ArrowUpFromLine },
  { label: "Adjust Stock", href: "/inventory/stock-adjustment", icon: SlidersHorizontal },
  { label: "New POS Sale", href: "/pos", icon: ShoppingCart },
];

export default async function DashboardPage() {
  const data = await getDashboardData();

  return (
    <div>
      <PageHeader
        title="Dashboard"
        description="An overview of Softoi's products, stock, and today's sales."
      />

      {/* Quick actions */}
      <div className="mb-6">
        <h2 className="mb-3 text-sm font-medium text-ink-muted">Quick actions</h2>
        <div className="flex flex-wrap gap-2">
          {quickActions.map((action) => {
            const Icon = action.icon;
            return (
              <Link
                key={action.href}
                href={action.href}
                className="flex items-center gap-2 rounded-md border border-border bg-surface px-4 py-2.5 text-sm font-medium text-ink transition-colors hover:border-brand hover:text-brand"
              >
                <Icon size={16} strokeWidth={2} />
                {action.label}
              </Link>
            );
          })}
        </div>
      </div>

      {/* Inventory summary */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <StatCard label="Total Products" value={String(data.totalProducts)} icon={Package} />
        <StatCard label="Units in Stock" value={String(data.totalUnits)} icon={Boxes} />
        <StatCard
          label="Low Stock"
          value={String(data.lowStockCount)}
          icon={AlertTriangle}
          tone="warn"
        />
        <StatCard
          label="Out of Stock"
          value={String(data.outOfStockCount)}
          icon={XCircle}
          tone="bad"
        />
        <StatCard
          label="Inventory Value"
          value={formatCurrency(data.inventoryValue)}
          icon={Wallet}
        />
      </div>

      {/* Sales summary */}
      <div className="mt-4 grid grid-cols-2 gap-4">
        <StatCard label="Today's Sales" value={formatCurrency(data.todaysSales)} icon={Wallet} />
        <StatCard label="Today's Orders" value={String(data.todaysOrdersCount)} icon={Receipt} />
      </div>

      {/* All-time sales summary */}
      <div className="mt-4">
        <h2 className="mb-3 text-sm font-medium text-ink-muted">All-time sales summary</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="Net Sales" value={formatCurrency(data.netSales)} icon={TrendingUp} />
          <StatCard label="Net Cost Price" value={formatCurrency(data.netCostPrice)} icon={Coins} />
          <StatCard label="Net Discount Given" value={formatCurrency(data.netDiscount)} icon={BadgePercent} tone="warn" />
          <StatCard label="Profit" value={formatCurrency(data.netProfit)} icon={IndianRupee} tone="good" />
        </div>
      </div>

      <div className="mt-8 grid gap-4 lg:grid-cols-2">
        {/* Low stock products */}
        <div className="rounded-lg border border-border bg-surface p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[15px] font-medium text-ink">Low stock products</h2>
            <Link href="/inventory/low-stock" className="text-sm font-medium text-brand hover:underline">
              View all
            </Link>
          </div>
          {data.lowStockProducts.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-muted">
              Nothing is running low right now.
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {data.lowStockProducts.map((p) => (
                <li key={p.id} className="flex items-center justify-between py-3">
                  <div>
                    <p className="text-[14px] font-medium text-ink">{p.name}</p>
                    <p className="text-xs text-ink-muted">Minimum {p.minimumStock}</p>
                  </div>
                  <span className="rounded-md bg-warn-tint px-2.5 py-1 text-xs font-medium text-warn">
                    {p.currentStock} left
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Recent stock activity */}
        <div className="rounded-lg border border-border bg-surface p-5">
          <h2 className="mb-3 text-[15px] font-medium text-ink">Recent stock activity</h2>
          {data.recentMovements.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-muted">
              No stock movements recorded yet.
            </p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {data.recentMovements.map((m) => (
                <li key={m.id} className="flex items-center justify-between py-3">
                  <div>
                    <p className="text-[14px] font-medium text-ink">{m.product.name}</p>
                    <p className="text-xs text-ink-muted">{m.reason}</p>
                  </div>
                  <span className="text-sm font-medium text-ink-muted">
                    {m.quantity > 0 ? "+" : ""}
                    {m.quantity}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}