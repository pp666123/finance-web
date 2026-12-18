/** 千元 → 億元 */
export const toYi = (thousand: number | null | undefined) =>
  thousand == null ? null : thousand / 100_000;

export function fmtYi(thousand: number | null | undefined, digits = 2): string {
  const v = toYi(thousand);
  if (v == null) return "—";
  return v.toLocaleString("zh-TW", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function fmtPct(v: number | null | undefined, digits = 2, sign = true): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const s = v.toFixed(digits);
  return `${sign && v > 0 ? "+" : ""}${s}%`;
}

export function fmtNum(v: number | null | undefined, digits = 2): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toLocaleString("zh-TW", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** 台股慣例：紅漲綠跌 */
export const trendClass = (v: number | null | undefined) =>
  v == null || v === 0 ? "" : v > 0 ? "up" : "down";

export const MARKET_NAME: Record<string, string> = { sii: "上市", otc: "上櫃" };
