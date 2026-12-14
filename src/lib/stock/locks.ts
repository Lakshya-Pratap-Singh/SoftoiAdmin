import { Prisma } from "@prisma/client";

/**
 * Acquire row-level locks for stock-bearing products in a stable order.
 * Every workflow that mutates stock should use this helper before reading
 * currentStock, so overlapping transactions cannot overwrite stale values.
 */
export async function lockProductsForUpdate(
  tx: Prisma.TransactionClient,
  productIds: string[]
) {
  const ids = [...new Set(productIds)].sort();
  if (!ids.length) return;

  await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id
    FROM products
    WHERE id IN (${Prisma.join(ids)})
    ORDER BY id
    FOR UPDATE
  `;
}

/** Serialize cancellation checks so one order cannot restore stock twice. */
export async function lockOrderForUpdate(
  tx: Prisma.TransactionClient,
  orderId: string
) {
  await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id
    FROM orders
    WHERE id = ${orderId}
    FOR UPDATE
  `;
}
