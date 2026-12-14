import Link from "next/link";

type SearchValues = Record<string, string | undefined>;

export function Pagination({
  basePath,
  searchParams,
  page,
  totalPages,
  totalCount,
  pageSize,
}: {
  basePath: string;
  searchParams: SearchValues;
  page: number;
  totalPages: number;
  totalCount: number;
  pageSize: number;
}) {
  if (totalCount <= pageSize) return null;

  function href(nextPage: number) {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(searchParams)) {
      if (key !== "page" && value) params.set(key, value);
    }
    params.set("page", String(nextPage));
    return `${basePath}?${params.toString()}`;
  }

  return (
    <nav aria-label="Pagination" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
      <p className="text-ink-muted">
        Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, totalCount)} of {totalCount}
      </p>
      <div className="flex items-center gap-2">
        {page > 1 ? (
          <Link href={href(page - 1)} className="rounded-md border border-border px-3 py-2 hover:bg-surface-sunken">Previous</Link>
        ) : (
          <span className="rounded-md border border-border px-3 py-2 text-ink-muted opacity-50">Previous</span>
        )}
        <span className="px-2 text-ink-muted">Page {page} of {totalPages}</span>
        {page < totalPages ? (
          <Link href={href(page + 1)} className="rounded-md border border-border px-3 py-2 hover:bg-surface-sunken">Next</Link>
        ) : (
          <span className="rounded-md border border-border px-3 py-2 text-ink-muted opacity-50">Next</span>
        )}
      </div>
    </nav>
  );
}
