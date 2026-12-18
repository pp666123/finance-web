import { getDb } from "@/lib/data/db";
import { getCompany, getIndicators, getLatestQuote, getRevenue } from "@/lib/data/queries";

export interface HoldingRow {
  code: string;
  name: string;
  close: number | null;
  change: number | null;
  changePct: number | null;
  revYoy: number | null;
  revLabel: string | null;
  ttmEps: number | null;
  pe: number | null;
}

export function isHolding(code: string): boolean {
  return !!getDb().prepare(`SELECT 1 FROM holdings WHERE code = ?`).get(code);
}

export function addHolding(code: string) {
  const c = getCompany(code.trim().toUpperCase());
  if (!c) throw new Error(`資料庫裡找不到代號 ${code}`);
  getDb().prepare(`INSERT OR IGNORE INTO holdings (code) VALUES (?)`).run(c.code);
  return c;
}

export function removeHolding(code: string) {
  getDb().prepare(`DELETE FROM holdings WHERE code = ?`).run(code);
}

export function getHoldings(): HoldingRow[] {
  const codes = getDb()
    .prepare(`SELECT code FROM holdings ORDER BY added_at, code`)
    .all() as { code: string }[];
  return codes.map(({ code }) => {
    const c = getCompany(code);
    const q = getLatestQuote(code);
    const last = getRevenue(code).at(-1);
    const ind = getIndicators(code);
    const prevClose = q?.close != null && q.change != null ? q.close - q.change : null;
    return {
      code,
      name: c?.name ?? code,
      close: q?.close ?? null,
      change: q?.change ?? null,
      changePct: prevClose && q?.change != null ? (q.change / prevClose) * 100 : null,
      revYoy: last?.yoy ?? null,
      revLabel: last ? `${last.month} 月` : null,
      ttmEps: ind.ttm?.eps ?? null,
      pe: ind.pe,
    };
  });
}
