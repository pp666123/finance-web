/** 個股每日收盤與法人買賣超（張），買賣策略頁的圖用 */
import { getDb } from "@/lib/data/db";

export interface PricePoint {
  date: string;
  close: number;
  total: number | null; // 三大法人合計（張）
}

export function stockPrices(code: string): { code: string; name: string | null; prices: PricePoint[] } {
  const db = getDb();
  const prices = db
    .prepare(
      `SELECT q.date, q.close, i.total_net / 1000.0 AS total
       FROM daily_quote q LEFT JOIN institutional i ON i.code = q.code AND i.date = q.date
       WHERE q.code = ? AND q.close IS NOT NULL ORDER BY q.date`,
    )
    .all(code) as PricePoint[];
  const name = (db.prepare(`SELECT name FROM companies WHERE code = ?`).get(code) as { name: string } | undefined)?.name ?? null;
  return { code, name, prices };
}
