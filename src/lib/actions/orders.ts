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
          // Serialize stock-changing transactions for these products. Lock in
          // stable ID order so overlapping multi-product carts avoid deadlocks.
          const productIds = [...new Set(items.map((item) => item.productId))].sort();
          await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM products
            WHERE id IN (${Prisma.join(productIds)})
            ORDER BY id
            FOR UPDATE
          `;

          const products = await tx.product.findMany({
            where: { id: { in: items.map((i) => i.productId) } },
          });
          const productMap = new Map(products.map((p) => [p.id, p]));

          // Validate the total requested quantity per product. A cart can
          // contain the same product on multiple lines, so checking each line
          // independently can otherwise allow an oversell.
          const requestedByProduct = new Map<string, number>();
          for (const item of items) {
            requestedByProduct.set(
              item.productId,
              (requestedByProduct.get(item.productId) ?? 0) + item.quantity
            );
          }
          for (const [productId, requestedQuantity] of requestedByProduct) {
            const product = productMap.get(productId);
            if (!product) throw new Error("Product not found.");
            if (!allowNegative && requestedQuantity > product.currentStock) {
              throw new Error(`Insufficient stock for ${product.name}.`);
            }
          }

          const subtotal = items.reduce(
            (sum, i) => sum + i.unitPrice * i.quantity - i.discount,
            0
          );
          const total = Math.max(subtotal - orderDiscount, 0);

          let customerId: string | null = null;
          if (customerName) {
            const customer = await tx.customer.create({
              data: {
                name: customerName,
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

          // Preserve one ledger entry per cart line while calculating a
          // continuous before/after stock sequence for repeated products.
          const runningStock = new Map(
            products.map((product) => [product.id, product.currentStock])
          );
          const stockMovementRows = items.map((item) => {
            const product = productMap.get(item.productId)!;
            const previousQuantity = runningStock.get(product.id)!;
            const newQuantity = previousQuantity - item.quantity;
            runningStock.set(product.id, newQuantity);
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

          const stockUpdates = [...runningStock].map(([productId, newQuantity]) =>
            tx.product.update({
              where: { id: productId },
              data: { currentStock: newQuantity },
            })
          );

          await Promise.all([
            tx.orderItem.createMany({ data: orderItemRows }),
            tx.stockMovement.createMany({ data: stockMovementRows }),
            ...stockUpdates,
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
    // Lock the order first so two cancellation requests cannot both restore it.
    await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM orders WHERE id = ${id} FOR UPDATE
    `;
    const order = await tx.order.findUnique({
      where: { id },
      include: { items: true },
    });
    if (!order || order.status !== "COMPLETED") return;

    const productIds = [...new Set(
      order.items.flatMap((item) => item.productId ? [item.productId] : [])
    )].sort();

    if (productIds.length) {
      await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM products
        WHERE id IN (${Prisma.join(productIds)})
        ORDER BY id
        FOR UPDATE
      `;
    }

    const products = productIds.length ? await tx.product.findMany({
      where: { id: { in: productIds } },
      select: { id: true, currentStock: true },
    }) : [];
    const runningStock = new Map(products.map((product) => [product.id, product.currentStock]));
    const movementRows = order.items.flatMap((item) => {
      if (!item.productId) return [];
      const previousQuantity = runningStock.get(item.productId);
      if (previousQuantity === undefined) return [];
      const newQuantity = previousQuantity + item.quantity;
      runningStock.set(item.productId, newQuantity);
      return [{
        productId: item.productId,
        movementType: "STOCK_RESTORATION" as const,
        quantity: item.quantity,
        previousQuantity,
        newQuantity,
        reason: "Order cancelled",
        referenceType: "ORDER",
        referenceId: order.id,
      }];
    });

    await Promise.all([
      tx.order.update({ where: { id }, data: { status: "CANCELLED" } }),
      ...(movementRows.length ? [tx.stockMovement.createMany({ data: movementRows })] : []),
      ...[...runningStock].map(([productId, currentStock]) =>
        tx.product.update({ where: { id: productId }, data: { currentStock } })
      ),
    ]);
  });

  revalidatePath("/orders");
  revalidatePath(`/orders/${id}`);
  revalidatePath("/inventory");
  revalidatePath("/inventory/stock-history");
  revalidatePath("/inventory/low-stock");
  revalidatePath("/products");
  revalidatePath("/");
}
