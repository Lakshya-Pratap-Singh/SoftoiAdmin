"use client";

import { useTransition } from "react";
import { Download } from "lucide-react";

type ExportRow = Record<string, string | number | null | undefined>;

function dateStamp() {
  return new Date().toISOString().slice(0, 10);
}

export function SpreadsheetExportButtons({
  rows,
  filename,
  getRows,
}: {
  rows?: ExportRow[];
  filename: string;
  getRows?: () => Promise<ExportRow[]>;
}) {
  const [isPending, startTransition] = useTransition();

  function download(kind: "csv" | "xlsx") {
    startTransition(async () => {
      const exportRows = getRows ? await getRows() : rows ?? [];
      if (exportRows.length === 0) return;
      const XLSX = await import("xlsx");
      const worksheet = XLSX.utils.json_to_sheet(exportRows);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Export");
      XLSX.writeFile(workbook, `${filename}-${dateStamp()}.${kind}`, { bookType: kind });
    });
  }

  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={() => download("csv")} disabled={isPending || (!getRows && !(rows?.length))}
        className="flex items-center gap-2 rounded-md border border-border bg-surface px-4 py-2.5 text-sm font-medium text-ink hover:bg-surface-sunken disabled:cursor-not-allowed disabled:opacity-60">
        <Download size={16} /> {isPending ? "Preparing…" : "Export CSV"}
      </button>
      <button type="button" onClick={() => download("xlsx")} disabled={isPending || (!getRows && !(rows?.length))}
        className="flex items-center gap-2 rounded-md border border-border bg-surface px-4 py-2.5 text-sm font-medium text-ink hover:bg-surface-sunken disabled:cursor-not-allowed disabled:opacity-60">
        <Download size={16} /> {isPending ? "Preparing…" : "Export Excel"}
      </button>
    </div>
  );
}
