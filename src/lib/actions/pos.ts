"use server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

const PAGE_SIZE = 24;

export type PosProductSearchInput = {
  query?: string;
  categoryId?: string | null;
  skip?: number;
};

export async function searchPosProducts(input: PosProductSearchInput) {
  const session = await auth();
  if (!session?.user?.id) {
    throw new Error("You must be signed in to search POS products.");
  }

  const query = (input.query ?? "").trim().slice(0, 100);
  const categoryId = input.categoryId?.trim() || null;
  const skip = Number.isSafeInteger(input.skip)
    ? Math.min(Math.max(input.skip ?? 0, 0), 100_000)
    : 0;

  const products = await prisma.product.findMany({
    where: {
      status: "ACTIVE",
      ...(categoryId ? { categoryId } : {}),
      ...(query
        ? {
            OR: [
              { name: { contains: query, mode: "insensitive" } },
              { productCode: { contains: query, mode: "insensitive" } },
              { sku: { contains: query, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    skip,
    take: PAGE_SIZE + 1,
    select: {
      id: true,
      name: true,
      sku: true,
      productCode: true,
      currentStock: true,
      sellingPrice: true,
      imageUrl: true,
      categoryId: true,
    },
  });

  const hasMore = products.length > PAGE_SIZE;
  return {
    products: products.slice(0, PAGE_SIZE).map((product) => ({
      ...product,
      sellingPrice: product.sellingPrice?.toString() ?? null,
    })),
    hasMore,
  };
}
