"use server";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import type { ActionState } from "@/lib/actions/categories";

function revalidateStockPaths(productId: string) {
  revalidatePath("/inventory");
  revalidatePath("/inventory/stock-history");
  revalidatePath("/inventory/low-stock");
  revalidatePath("/products");
  revalidatePath(`/products/${productId}`);
  revalidatePath("/");
}

async function lockProducts(tx: Prisma.TransactionClient, productIds: string[]) {
  const ids = [...new Set(productIds)].sort();
  if (!ids.length) return;
  await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM products
    WHERE id IN (${Prisma.join(ids)})
    ORDER BY id
    FOR UPDATE
  `;
}

export async function stockIn(_prevState: ActionState, formData: FormData): Promise<ActionState> {
  const productId = String(formData.get("productId") ?? "");
  const quantity = Number(formData.get("quantity") ?? 0);
  const reason = String(formData.get("reason") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim();

  if (!productId) return { error: "Select a product." };
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    return { error: "Quantity must be a positive whole number." };
  }
  if (!reason) return { error: "Select a reason." };

  const result = await prisma.$transaction(async (tx) => {
    const initialProduct = await tx.product.findUnique({
      where: { id: productId },
      select: { id: true, name: true, productType: true },
    });
    if (!initialProduct) return { error: "Product not found." } as const;

    const bom = initialProduct.productType === "FINISHED_PRODUCT"
      ? await tx.productComponent.findMany({
          where: { finishedProductId: productId },
          select: { componentProductId: true, quantity: true },
        })
      : [];

    await lockProducts(tx, [productId, ...bom.map((row) => row.componentProductId)]);

    const product = await tx.product.findUnique({
      where: { id: productId },
      select: { id: true, name: true, currentStock: true },
    });
    if (!product) return { error: "Product not found." } as const;

    const componentIds = bom.map((row) => row.componentProductId);
    const components = componentIds.length ? await tx.product.findMany({
      where: { id: { in: componentIds } },
      select: { id: true, name: true, currentStock: true },
    }) : [];
    const componentById = new Map(components.map((component) => [component.id, component]));
    const consumption = bom.map((row) => {
      const component = componentById.get(row.componentProductId);
      return {
        componentId: row.componentProductId,
        componentName: component?.name ?? "Component",
        currentStock: component?.currentStock ?? 0,
        consumed: Math.round(Number(row.quantity) * quantity),
      };
    }).filter((row) => row.consumed > 0);

    const settings = await tx.settings.findFirst({ select: { allowNegativeStock: true } });
    const allowNegative = settings?.allowNegativeStock ?? false;
    if (!allowNegative) {
      const short = consumption.find((row) => row.consumed > row.currentStock);
      if (short) {
        return {
          error: `Not enough "${short.componentName}" in stock — need ${short.consumed}, only ${short.currentStock} available.`,
        } as const;
      }
    }

    const newQuantity = product.currentStock + quantity;
    await tx.product.update({
      where: { id: productId },
      data: { currentStock: newQuantity },
    });
    await tx.stockMovement.create({
      data: {
        productId,
        movementType: "STOCK_IN",
        quantity,
        previousQuantity: product.currentStock,
        newQuantity,
        reason,
        notes: notes || null,
      },
    });

    if (consumption.length) {
      await Promise.all(consumption.map(async (row) => {
        const newComponentQuantity = row.currentStock - row.consumed;
        await tx.product.update({
          where: { id: row.componentId },
          data: { currentStock: newComponentQuantity },
        });
        await tx.stockMovement.create({
          data: {
            productId: row.componentId,
            movementType: "COMPONENT_CONSUMED",
            quantity: -row.consumed,
            previousQuantity: row.currentStock,
            newQuantity: newComponentQuantity,
            reason: `Used to produce ${quantity} × ${product.name}`,
            referenceType: "PRODUCT",
            referenceId: productId,
          },
        });
      }));
    }
    return { productId, componentIds };
  });

  if ("error" in result) return result;
  revalidateStockPaths(productId);
  result.componentIds.forEach((id) => revalidateStockPaths(id));
  redirect("/inventory/stock-history");
}

export async function stockOut(_prevState: ActionState, formData: FormData): Promise<ActionState> {
  const productId = String(formData.get("productId") ?? "");
  const quantity = Number(formData.get("quantity") ?? 0);
  const reason = String(formData.get("reason") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim();

  if (!productId) return { error: "Select a product." };
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    return { error: "Quantity must be a positive whole number." };
  }
  if (!reason) return { error: "Select a reason." };

  const result = await prisma.$transaction(async (tx) => {
    await lockProducts(tx, [productId]);
    const product = await tx.product.findUnique({
      where: { id: productId },
      select: { id: true, currentStock: true },
    });
    if (!product) return { error: "Product not found." } as const;

    const settings = await tx.settings.findFirst({ select: { allowNegativeStock: true } });
    const allowNegative = settings?.allowNegativeStock ?? false;
    if (!allowNegative && quantity > product.currentStock) {
      return { error: "Insufficient stock available." } as const;
    }

    const newQuantity = product.currentStock - quantity;
    await tx.product.update({ where: { id: productId }, data: { currentStock: newQuantity } });
    await tx.stockMovement.create({
      data: {
        productId,
        movementType: "STOCK_OUT",
        quantity: -quantity,
        previousQuantity: product.currentStock,
        newQuantity,
        reason,
        notes: notes || null,
      },
    });
    return { productId };
  });

  if ("error" in result) return result;
  revalidateStockPaths(productId);
  redirect("/inventory/stock-history");
}

export async function stockAdjustment(
  _prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  const productId = String(formData.get("productId") ?? "");
  const actualQuantityRaw = String(formData.get("actualQuantity") ?? "").trim();
  const actualQuantity = Number(actualQuantityRaw);
  const reason = String(formData.get("reason") ?? "").trim();
  const notes = String(formData.get("notes") ?? "").trim();

  if (!productId) return { error: "Select a product." };
  if (!actualQuantityRaw || !Number.isSafeInteger(actualQuantity) || actualQuantity < 0) {
    return { error: "Physical quantity must be a whole number of 0 or more." };
  }
  if (!reason) return { error: "Select a reason." };

  const result = await prisma.$transaction(async (tx) => {
    await lockProducts(tx, [productId]);
    const product = await tx.product.findUnique({
      where: { id: productId },
      select: { id: true, currentStock: true },
    });
    if (!product) return { error: "Product not found." } as const;

    const difference = actualQuantity - product.currentStock;
    if (difference === 0) {
      return { error: "Physical count matches system stock — nothing to adjust." } as const;
    }

    await tx.product.update({
      where: { id: productId },
      data: { currentStock: actualQuantity },
    });
    await tx.stockMovement.create({
      data: {
        productId,
        movementType: "STOCK_ADJUSTMENT",
        quantity: difference,
        previousQuantity: product.currentStock,
        newQuantity: actualQuantity,
        reason,
        notes: notes || null,
      },
    });
    return { productId };
  });

  if ("error" in result) return result;
  revalidateStockPaths(productId);
  redirect("/inventory/stock-history");
}
