import { prisma } from "@/lib/prisma";
import { PosScreen } from "@/components/pos/pos-screen";

const POS_PAGE_SIZE = 24;

export default async function PosPage() {
  const [products, stalls, categories] = await Promise.all([
    prisma.product.findMany({
      where: { status: "ACTIVE" },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: POS_PAGE_SIZE + 1,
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
    }),
    prisma.stall.findMany({
      where: { status: "ACTIVE" },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.category.findMany({
      where: { status: "ACTIVE" },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
  ]);

  const hasMoreProducts = products.length > POS_PAGE_SIZE;
  const productsForClient = products.slice(0, POS_PAGE_SIZE).map((p) => ({
    ...p,
    sellingPrice: p.sellingPrice?.toString() ?? null,
  }));

  return (
    <PosScreen
      initialProducts={productsForClient}
      initialHasMore={hasMoreProducts}
      stalls={stalls}
      categories={categories}
    />
  );
}