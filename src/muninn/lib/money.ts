// Shared by server pages and client components.

export function formatMoney(cents: number, currency: string, compact = false): string {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      notation: compact && Math.abs(cents) >= 1_000_000 ? "compact" : "standard",
      maximumFractionDigits: compact ? 0 : 2,
    }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}

/** "49.99", "$1,234.50" or "1.234,56" → cents; null when it isn't a non-negative amount. */
export function parseAmount(raw: string): number | null {
  let s = raw.trim().replace(/[^\d.,-]/g, "");
  if (!s || s === "-" || s === "--") return null;
  if (/,\d{2}$/.test(s) && !/\.\d{2}$/.test(s)) s = s.replace(/\./g, "").replace(",", "."); // 1.234,56
  else s = s.replace(/,/g, "");
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}
