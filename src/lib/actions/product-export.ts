"use server";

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
