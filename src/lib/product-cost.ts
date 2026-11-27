export const EXTRA_COST_FIELDS = [
  { key: "materialCost", label: "Material cost" },
  { key: "labourCost", label: "Labour cost" },
  { key: "transportCost", label: "Transport cost" },
  { key: "packingCost", label: "Packing cost" },
  { key: "otherCost", label: "Others" },
] as const;

export type ExtraCostKey = (typeof EXTRA_COST_FIELDS)[number]["key"];

/** Parse a form/number-ish value to a non-negative number, or null if blank/invalid. */
export function toAmount(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const str = String(value).trim();
  if (!str) return null;
  const num = Number(str);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

/** Final cost = base cost + every extra that was filled in. Null only if nothing was entered. */
export function computeFinalCost(base: number | null, extras: (number | null)[]): number | null {
  const all = [base, ...extras].filter((n): n is number => n !== null);
  if (all.length === 0) return null;
  return Math.round(all.reduce((a, b) => a + b, 0) * 100) / 100;
}