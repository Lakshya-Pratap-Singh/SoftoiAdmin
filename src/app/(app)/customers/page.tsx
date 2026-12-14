import Link from "next/link";
import { Plus, Users } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { PageHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { SpreadsheetExportButtons } from "@/components/ui/spreadsheet-export-buttons";
import { Pagination } from "@/components/ui/pagination";
import { getCustomerExportRows } from "@/lib/actions/product-export";

export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const params = await searchParams;
  const pageSize = 50;
  const requestedPage = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);
  const totalCount = await prisma.customer.count();
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const customers = totalCount === 0 ? [] : await prisma.customer.findMany({
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    skip: (page - 1) * pageSize,
    take: pageSize,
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

  return (
    <div>
      <PageHeader
        title="Customers"
        description="Basic customer records linked to orders."
        actions={
          <div className="flex items-center gap-2">
            <SpreadsheetExportButtons
              filename="customers"
              getRows={getCustomerExportRows}
            />
            <Link
              href="/customers/new"
              className="flex items-center gap-2 rounded-md bg-brand px-4 py-2.5 text-sm font-medium text-white hover:opacity-90"
            >
              <Plus size={16} /> Add Customer
            </Link>
          </div>
        }
      />

      {customers.length === 0 ? (
        <EmptyState icon={Users} title="No customers yet" description="Customers are optional for POS sales, but you can add them here too." />
      ) : (
        <div className="overflow-hidden rounded-lg border border-border bg-surface">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface-sunken text-xs text-ink-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Name</th>
                <th className="px-4 py-3 font-medium">Phone</th>
                <th className="px-4 py-3 font-medium">Email</th>
                <th className="px-4 py-3 font-medium">Orders</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {customers.map((c) => (
                <tr key={c.id}>
                  <td className="px-4 py-3 font-medium text-ink">{c.name}</td>
                  <td className="px-4 py-3 text-ink-muted">{c.phone || "—"}</td>
                  <td className="px-4 py-3 text-ink-muted">{c.email || "—"}</td>
                  <td className="px-4 py-3 text-ink-muted">{c._count.orders}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination
        basePath="/customers"
        searchParams={params}
        page={page}
        totalPages={totalPages}
        totalCount={totalCount}
        pageSize={pageSize}
      />
    </div>
  );
}