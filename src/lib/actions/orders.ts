"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { generateOrderNumber } from "@/lib/id-generators";
import type { ActionState } from "@/lib/actions/categories";

type CartItem = {
  productId: string;
  quantity: number;
  unitPrice: number;
  discount: number;
};

export async function createOrder(
  _prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  const itemsRaw = String(formData.get("items") ?? "[]");
  let items: CartItem[] = [];
  try {
    items = JSON.parse(itemsRaw);
  } catch {
    return { error: "Cart data was invalid. Please try again." };
  }
  if (!Array.isArray(items) || items.length === 0) {
    return { error: "Add at least one product to the cart." };
  }

  const salesChannel = String(formData.get("salesChannel") ?? "OFFLINE_STALL");
  const stallId = String(formData.get("stallId") ?? "").trim();
  const paymentMethod = String(formData.get("paymentMethod") ?? "CASH");
  const orderDiscount = Number(formData.get("orderDiscount") ?? 0) || 0;
  const notes = String(formData.get("notes") ?? "").trim();
  const customerName = String(formData.get("customerName") ?? "").trim();
  const customerPhone = String(formData.get("customerPhone") ?? "").trim();
  const customerEmail = String(formData.get("customerEmail") ?? "").trim();

  const settings = await prisma.settings.findFirst();
  const allowNegative = settings?.allowNegativeStock ?? false;

  // orderNumber is generated from a simple count() and is a unique column.
  // Two sales completed close together (e.g. a double-tap on "Complete
  // Sale") can both read the same count before either commits, so the
  // second one collides. Retry a few times with a fresh count rather than
  // failing the whole sale on what's usually just a timing collision.
  const MAX_ATTEMPTS = 5;

  try {
    let order: Awaited<ReturnType<typeof prisma.order.create>> | undefined;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        order = await prisma.$transaction(async (tx) => {
          const products = await tx.product.findMany({
            where: { id: { in: items.map((i) => i.productId) } },
          });
          const productMap = new Map(products.map((p) => [p.id, p]));

          // Validate stock for every line before making any changes
          for (const item of items) {
            const product = productMap.get(item.productId);
            if (!product) throw new Error(`Product not found.`);
            if (!allowNegative && item.quantity > product.currentStock) {
              throw new Error(`Insufficient stock for ${product.name}.`);
            }
          }

          const subtotal = items.reduce(
            (sum, i) => sum + i.unitPrice * i.quantity - i.discount,
            0
          );
          const total = Math.max(subtotal - orderDiscount, 0);

          let customerId: string | null = null;
          if (customerName || customerPhone) {
            const customer = await tx.customer.create({
              data: {
                name: customerName || "Walk-in",
                phone: customerPhone || null,
                email: customerEmail || null,
              },
            });
            customerId = customer.id;
          }

          const orderNumber = await generateOrderNumber();
          const createdOrder = await tx.order.create({
            data: {
              orderNumber,
              customerId,
              salesChannel: salesChannel as never,
              stallId: stallId || null,
              status: "COMPLETED",
              paymentStatus: "PAID",
              paymentMethod: paymentMethod as never,
              subtotal,
              discount: orderDiscount,
              total,
              notes: notes || null,
            },
          });

          // Batch the per-line writes instead of awaiting them one at a
          // time: createMany for order items and stock movements (each
          // line is independent), and the stock-quantity updates run
          // concurrently too (different rows, no conflict between them).
          // This turns ~3 x cart-length sequential round trips into a
          // small, mostly-parallel batch — the main reason larger carts
          // were slow enough to hit the transaction timeout.
          const orderItemRows = items.map((item) => {
            const product = productMap.get(item.productId)!;
            return {
              orderId: createdOrder.id,
              productId: product.id,
              productNameSnapshot: product.name,
              skuSnapshot: product.sku,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
              discount: item.discount,
              total: item.unitPrice * item.quantity - item.discount,
            };
          });

          const stockMovementRows = items.map((item) => {
            const product = productMap.get(item.productId)!;
            const previousQuantity = product.currentStock;
            const newQuantity = previousQuantity - item.quantity;
            return {
              productId: product.id,
              movementType: "POS_SALE" as const,
              quantity: -item.quantity,
              previousQuantity,
              newQuantity,
              reason: "POS Sale",
              referenceType: "ORDER" as const,
              referenceId: createdOrder.id,
            };
          });

          await Promise.all([
            tx.orderItem.createMany({ data: orderItemRows }),
            tx.stockMovement.createMany({ data: stockMovementRows }),
            ...stockMovementRows.map((row) =>
              tx.product.update({
                where: { id: row.productId },
                data: { currentStock: row.newQuantity },
              })
            ),
          ]);

          return createdOrder;
        }, {
          // Each cart line does 3 sequential writes (order item, stock
          // update, stock movement). Over a serverless Postgres connection
          // (e.g. Neon), that adds up fast — Prisma's 5s default timeout
          // was getting hit once a cart had more than a handful of lines.
          maxWait: 10_000,
          timeout: 20_000,
        });
        break; // success — stop retrying
      } catch (err) {
        const isOrderNumberCollision =
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === "P2002" &&
          Array.isArray(err.meta?.target) &&
          (err.meta.target as string[]).some(
            (t) => t.toLowerCase().includes("order_number") || t.toLowerCase().includes("ordernumber")
          );

        if (isOrderNumberCollision && attempt < MAX_ATTEMPTS) {
          continue; // retry with a freshly generated order number
        }
        throw err; // real failure (or retries exhausted) — handled below
      }
    }

    if (!order) {
      throw new Error("Could not generate a unique order number after several attempts.");
    }

    revalidatePath("/orders");
    revalidatePath("/inventory");
    revalidatePath("/inventory/stock-history");
    revalidatePath("/inventory/low-stock");
    revalidatePath("/products");
    revalidatePath("/");
    redirect(`/orders/${order.id}`);
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Insufficient")) {
      return { error: err.message };
    }
    if (err instanceof Error && err.message === "NEXT_REDIRECT") throw err;
    // Log the real error so it's diagnosable — the generic message below
    // is all the browser sees, but the actual cause lands in the server
    // console (your `npm run dev` terminal, or Vercel's Function Logs).
    console.error("[createOrder] failed:", err);
    return { error: "Something went wrong completing the sale. Please try again." };
  }
}

export async function cancelOrder(id: string) {
  "use server";

  await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id },
      include: { items: true },
    });
    if (!order || order.status !== "COMPLETED") return;

    await tx.order.update({ where: { id }, data: { status: "CANCELLED" } });

    for (const item of order.items) {
      if (!item.productId) continue;
      const product = await tx.product.findUnique({ where: { id: item.productId } });
      if (!product) continue;

      const previousQuantity = product.currentStock;
      const newQuantity = previousQuantity + item.quantity;

      await tx.product.update({
        where: { id: product.id },
        data: { currentStock: newQuantity },
      });

      await tx.stockMovement.create({
        data: {
          productId: product.id,
          movementType: "STOCK_RESTORATION",
          quantity: item.quantity,
          previousQuantity,
          newQuantity,
          reason: "Order cancelled",
          referenceType: "ORDER",
          referenceId: order.id,
        },
      });
    }
  });

  revalidatePath("/orders");
  revalidatePath(`/orders/${id}`);
  revalidatePath("/inventory");
  revalidatePath("/inventory/stock-history");
  revalidatePath("/inventory/low-stock");
  revalidatePath("/products");
  revalidatePath("/");
}