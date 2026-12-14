"use server";

import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { getStockStatus, STOCK_STATUS_LABEL } from "@/lib/stock-status";

type ProductFilters = {
  q?: string;
  category?: string;
  type?: string;
  stockStatus?: string;
  status?: string;
};
type ExportRow = Record<string, string | number>;

function typeLabel(type: string) {
  return type.toLowerCase().split("_").map((word) => word[0].toUpperCase() + word.slice(1)).join(" ");
}

function productWhere(filters: ProductFilters) {
  const q = filters.q?.trim();
  return {
    status: filters.status === "ARCHIVED" ? "ARCHIVED" as const : filters.status === "ALL" ? undefined : "ACTIVE" as const,
    ...(filters.category ? { categoryId: filters.category } : {}),
    ...(filters.type && ["FINISHED_PRODUCT", "RAW_MATERIAL", "COMPONENT"].includes(filters.type)
      ? { productType: filters.type as "FINISHED_PRODUCT" | "RAW_MATERIAL" | "COMPONENT" }
      : {}),
    ...(q ? {
      OR: [
        { name: { contains: q, mode: "insensitive" as const } },
        { sku: { contains: q, mode: "insensitive" as const } },
        { productCode: { contains: q, mode: "insensitive" as const } },
      ],
    } : {}),
  };
}

async function stockStatusIds(stockStatus?: string) {
  if (!["IN_STOCK", "LOW_STOCK", "OUT_OF_STOCK"].includes(stockStatus ?? "")) return undefined;
  const rows = stockStatus === "OUT_OF_STOCK"
    ? await prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM products WHERE "currentStock" = 0`
    : stockStatus === "LOW_STOCK"
      ? await prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM products WHERE "currentStock" > 0 AND "currentStock" <= "minimumStock"`
      : await prisma.$queryRaw<Array<{ id: string }>>`SELECT id FROM products WHERE "currentStock" > "minimumStock"`;
  return rows.map((row) => row.id);
}

export async function getProductExportRows(filters: ProductFilters): Promise<ExportRow[]> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("You must be signed in to export products.");

  const ids = await stockStatusIds(filters.stockStatus);
  if (ids && ids.length === 0) return [];
  const products = await prisma.product.findMany({
    where: { ...productWhere(filters), ...(ids ? { id: { in: ids } } : {}) },
    orderBy: { createdAt: "desc" },
    select: {
      id: true, productCode: true, name: true, sku: true, categoryId: true,
      category: { select: { name: true } }, artisanId: true, productType: true,
      description: true, costPrice: true, sellingPrice: true, currentStock: true,
      minimumStock: true, status: true, notes: true, imageUrl: true, createdAt: true,
    },
  });

  return products.map((product) => ({
    "Product ID (PK)": product.id,
    "Product Code": product.productCode,
    "Product Name": product.name,
    SKU: product.sku ?? "",
    "Category ID (FK)": product.categoryId ?? "",
    Category: product.category?.name ?? "",
    "Artisan ID (FK)": product.artisanId ?? "",
    "Product Type": typeLabel(product.productType),
    Description: product.description ?? "",
    "Cost Price": product.costPrice?.toString() ?? "",
    "Selling Price": product.sellingPrice?.toString() ?? "",
    "Current Stock": product.currentStock,
    "Minimum Stock": product.minimumStock,
    "Stock Status": STOCK_STATUS_LABEL[getStockStatus(product.currentStock, product.minimumStock)],
    Status: product.status === "ACTIVE" ? "Active" : "Archived",
    Notes: product.notes ?? "",
    "Image URL": product.imageUrl ?? "",
    "Created At": product.createdAt.toISOString().slice(0, 10),
  }));
}

export async function getInventoryExportRows(q?: string): Promise<ExportRow[]> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("You must be signed in to export inventory.");

  const products = await prisma.product.findMany({
    where: {
      status: "ACTIVE",
      ...(q?.trim() ? {
        OR: [
          { name: { contains: q.trim(), mode: "insensitive" } },
          { sku: { contains: q.trim(), mode: "insensitive" } },
          { productCode: { contains: q.trim(), mode: "insensitive" } },
        ],
      } : {}),
    },
    orderBy: { name: "asc" },
    select: {
      id: true, productCode: true, name: true, sku: true, categoryId: true,
      category: { select: { name: true } }, artisanId: true, productType: true,
      description: true, costPrice: true, sellingPrice: true, currentStock: true,
      minimumStock: true, notes: true, imageUrl: true,
    },
  });

  return products.map((product) => ({
    "Product ID (PK)": product.id,
    "Product Code": product.productCode,
    "Product Name": product.name,
    SKU: product.sku ?? "",
    "Category ID (FK)": product.categoryId ?? "",
    Category: product.category?.name ?? "",
    "Artisan ID (FK)": product.artisanId ?? "",
    "Product Type": typeLabel(product.productType),
    Description: product.description ?? "",
    "Cost Price": product.costPrice?.toString() ?? "",
    "Selling Price": product.sellingPrice?.toString() ?? "",
    "Current Stock": product.currentStock,
    "Minimum Stock": product.minimumStock,
    "Stock Status": STOCK_STATUS_LABEL[getStockStatus(product.currentStock, product.minimumStock)],
    Notes: product.notes ?? "",
    "Image URL": product.imageUrl ?? "",
  }));
}


type ProductPerformanceExportFilters = { from?: string; to?: string };

export async function getProductPerformanceExportRows(filters: ProductPerformanceExportFilters): Promise<ExportRow[]> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("You must be signed in to export product performance.");

  const fromDate = stockExportDate(filters.from);
  const toDate = stockExportDate(filters.to, true);
  const clauses: Prisma.Sql[] = [
    Prisma.sql`oi."productId" IS NOT NULL`,
    Prisma.sql`o.status::text = 'COMPLETED'`,
  ];
  if (fromDate) clauses.push(Prisma.sql`o."orderDate" >= ${fromDate}`);
  if (toDate) clauses.push(Prisma.sql`o."orderDate" < ${toDate}`);
  const whereSql = Prisma.join(clauses, " AND ");

  const rows = await prisma.$queryRaw<Array<{
    id: string;
    productCode: string;
    name: string;
    sku: string | null;
    categoryId: string | null;
    categoryName: string | null;
    artisanId: string | null;
    artisanName: string | null;
    artisanCode: string | null;
    unitsSold: bigint;
    revenue: string;
    orderLines: bigint;
    currentStock: number;
  }>>(Prisma.sql`
    SELECT
      p.id, p."productCode", p.name, p.sku, p."categoryId",
      c.name AS "categoryName", p."artisanId",
      a.name AS "artisanName", a.code AS "artisanCode",
      SUM(oi.quantity)::bigint AS "unitsSold",
      COALESCE(SUM(oi.total), 0)::text AS revenue,
      COUNT(*)::bigint AS "orderLines",
      p."currentStock"
    FROM order_items oi
    INNER JOIN orders o ON o.id = oi."orderId"
    INNER JOIN products p ON p.id = oi."productId"
    LEFT JOIN categories c ON c.id = p."categoryId"
    LEFT JOIN artisans a ON a.id = p."artisanId"
    WHERE ${whereSql}
    GROUP BY p.id, c.name, a.name, a.code
    ORDER BY SUM(oi.quantity) DESC, p.id ASC
  `);

  return rows.map((row, index) => ({
    Rank: index + 1,
    "Product ID (PK)": row.id,
    "Product Code": row.productCode,
    "Product Name": row.name,
    SKU: row.sku ?? "",
    "Category ID (FK)": row.categoryId ?? "",
    Category: row.categoryName ?? "",
    "Artisan ID (FK)": row.artisanId ?? "",
    Artisan: row.artisanName ? `${row.artisanName} (${row.artisanCode ?? ""})` : "",
    "Units Sold": Number(row.unitsSold),
    Revenue: row.revenue,
    "Order Lines": Number(row.orderLines),
    "Current Stock": row.currentStock,
  }));
}

export async function getLowStockExportRows(): Promise<ExportRow[]> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("You must be signed in to export low-stock products.");

  const products = await prisma.$queryRaw<Array<{
    id: string;
    productCode: string;
    name: string;
    sku: string | null;
    categoryId: string | null;
    artisanId: string | null;
    currentStock: number;
    minimumStock: number;
  }>>`
    SELECT id, "productCode", name, sku, "categoryId", "artisanId", "currentStock", "minimumStock"
    FROM products
    WHERE status::text = 'ACTIVE'
      AND "currentStock" <= "minimumStock"
    ORDER BY "currentStock" ASC, name ASC, id ASC
  `;

  return products.map((product) => ({
    "Product ID (PK)": product.id,
    "Product Code": product.productCode,
    Name: product.name,
    SKU: product.sku ?? "",
    "Category ID (FK)": product.categoryId ?? "",
    "Artisan ID (FK)": product.artisanId ?? "",
    "Current Stock": product.currentStock,
    "Minimum Stock": product.minimumStock,
    Status: product.currentStock === 0 ? "Out of stock" : "Low stock",
  }));
}

export async function getCustomerExportRows(): Promise<ExportRow[]> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("You must be signed in to export customers.");

  const customers = await prisma.customer.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    select: {
      id: true,
      name: true,
      phone: true,
      email: true,
      notes: true,
      createdAt: true,
      _count: { select: { orders: true } },
    },
  });

  return customers.map((customer) => ({
    "Customer ID (PK)": customer.id,
    Name: customer.name,
    Phone: customer.phone ?? "",
    Email: customer.email ?? "",
    Notes: customer.notes ?? "",
    "Order Count": customer._count.orders,
    "Created At": customer.createdAt.toISOString(),
  }));
}


type OrderExportFilters = { channel?: string; status?: string };

export async function getOrderExportRows(filters: OrderExportFilters): Promise<ExportRow[]> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("You must be signed in to export orders.");

  const channels = ["WEBSITE", "OFFLINE_STALL", "MALL", "EXHIBITION", "POPUP_STORE", "INSTAGRAM", "MANUAL_ORDER", "OTHER"];
  const statuses = ["DRAFT", "COMPLETED", "CANCELLED", "REFUNDED"];
  const orders = await prisma.order.findMany({
    where: {
      ...(filters.channel && channels.includes(filters.channel) ? { salesChannel: filters.channel as never } : {}),
      ...(filters.status && statuses.includes(filters.status) ? { status: filters.status as never } : {}),
    },
    orderBy: [{ orderDate: "desc" }, { id: "asc" }],
    select: {
      id: true,
      orderNumber: true,
      customerId: true,
      customer: { select: { name: true } },
      stallId: true,
      stall: { select: { name: true } },
      createdById: true,
      salesChannel: true,
      status: true,
      paymentStatus: true,
      paymentMethod: true,
      subtotal: true,
      discount: true,
      total: true,
      orderDate: true,
    },
  });

  const labelValue = (value: string) =>
    value.toLowerCase().split("_").map((word) => word[0].toUpperCase() + word.slice(1)).join(" ");

  return orders.map((order) => ({
    "Order ID (PK)": order.id,
    "Order Number": order.orderNumber,
    "Customer ID (FK)": order.customerId ?? "",
    Customer: order.customer?.name ?? "",
    "Stall ID (FK)": order.stallId ?? "",
    Stall: order.stall?.name ?? "",
    "Created By ID (FK)": order.createdById ?? "",
    Channel: labelValue(order.salesChannel),
    Status: labelValue(order.status),
    "Payment Status": labelValue(order.paymentStatus),
    "Payment Method": order.paymentMethod ? labelValue(order.paymentMethod) : "",
    Subtotal: order.subtotal.toString(),
    Discount: order.discount.toString(),
    Total: order.total.toString(),
    "Order Date": order.orderDate.toISOString(),
  }));
}


type StockHistoryExportFilters = { q?: string; type?: string; from?: string; to?: string };
const STOCK_MOVEMENT_TYPES = ["INITIAL_STOCK", "STOCK_IN", "STOCK_OUT", "STOCK_ADJUSTMENT", "POS_SALE", "ONLINE_ORDER", "ORDER_CANCELLATION", "STOCK_RESTORATION", "COMPONENT_CONSUMED"] as const;

function stockExportDate(value?: string, endOfDay = false) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) return undefined;
  if (endOfDay) date.setUTCDate(date.getUTCDate() + 1);
  return date;
}

export async function getStockHistoryExportRows(filters: StockHistoryExportFilters): Promise<ExportRow[]> {
  const session = await auth();
  if (!session?.user?.id) throw new Error("You must be signed in to export stock history.");
  const q = filters.q?.trim();
  const safeType = STOCK_MOVEMENT_TYPES.includes(filters.type as (typeof STOCK_MOVEMENT_TYPES)[number])
    ? filters.type as (typeof STOCK_MOVEMENT_TYPES)[number] : undefined;
  const fromDate = stockExportDate(filters.from);
  const toDate = stockExportDate(filters.to, true);
  const where = {
    ...(safeType ? { movementType: safeType } : {}),
    ...(q ? { product: { OR: [
      { name: { contains: q, mode: "insensitive" as const } },
      { sku: { contains: q, mode: "insensitive" as const } },
      { productCode: { contains: q, mode: "insensitive" as const } },
    ] } } : {}),
    ...(fromDate || toDate ? { movementDate: {
      ...(fromDate ? { gte: fromDate } : {}),
      ...(toDate ? { lt: toDate } : {}),
    } } : {}),
  };
  const movements = await prisma.stockMovement.findMany({
    where, orderBy: [{ movementDate: "desc" }, { id: "desc" }],
    select: {
      id: true, movementDate: true, productId: true, movementType: true, quantity: true,
      previousQuantity: true, newQuantity: true, referenceType: true, referenceId: true,
      reason: true, notes: true, createdById: true, createdBy: { select: { name: true } },
      product: { select: { name: true, sku: true, productCode: true, category: { select: { name: true } } } },
    },
  });
  const orderIds = Array.from(new Set(movements
    .filter((m) => m.referenceType === "ORDER" && m.referenceId)
    .map((m) => m.referenceId as string)));
  const orders = orderIds.length ? await prisma.order.findMany({
    where: { id: { in: orderIds } }, select: { id: true, orderNumber: true },
  }) : [];
  const orderNumberById = new Map(orders.map((order) => [order.id, order.orderNumber]));
  return movements.map((m) => ({
    "Movement ID (PK)": m.id, Date: m.movementDate.toISOString(),
    "Product ID (FK)": m.productId, "Product Code": m.product.productCode,
    Product: m.product.name, SKU: m.product.sku ?? "", Category: m.product.category?.name ?? "",
    Type: typeLabel(m.movementType), Quantity: m.quantity,
    "Previous Quantity": m.previousQuantity, "New Quantity": m.newQuantity,
    "Order ID (FK)": m.referenceType === "ORDER" ? m.referenceId ?? "" : "",
    "Order Number": m.referenceType === "ORDER" ? orderNumberById.get(m.referenceId ?? "") ?? "" : "",
    Reason: m.reason, Notes: m.notes ?? "", "Created By ID (FK)": m.createdById ?? "",
    "Created By": m.createdBy?.name ?? "",
  }));
}
