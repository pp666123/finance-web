/**
 * 收盤價（最新交易日）— 本益比等指標由資料庫裡的 EPS 自己算
 * 上市：TWSE OpenAPI  STOCK_DAY_ALL
 * 上櫃：TPEx OpenAPI  tpex_mainboard_daily_close_quotes
 * 每個市場只發 1 次請求。
 */
import { clean, fetchJson, parseNum } from "@/lib/data/crawler/http";
import { pick } from "@/lib/data/crawler/revenue";
import type { Market } from "@/lib/data/crawler/store";

const PRICE_URL: Record<Market, string> = {
  sii: "https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL",
  otc: "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes",
};

export interface QuoteRow {
  code: string;
  name: string;
  date: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  change: number | null;
  volume: number | null;
  value?: number | null; // 成交金額（元）
}

/** "1151016" (民國) 或 "20261016" → "2026-10-16" */
export function toIsoDate(raw: unknown): string | null {
  const s = String(raw ?? "").replace(/\D/g, "");
  if (s.length === 7) return `${Number(s.slice(0, 3)) + 1911}-${s.slice(3, 5)}-${s.slice(5, 7)}`;
  if (s.length === 8) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  return null;
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export async function crawlQuotes(market: Market): Promise<QuoteRow[]> {
  const prices = await fetchJson<Record<string, unknown>[]>(PRICE_URL[market]);
  const rows: QuoteRow[] = [];
  for (const p of prices) {
    const code = clean(String(pick(p, "Code", "SecuritiesCompanyCode", "公司代號", "代號") ?? ""));
    // 只留一般股票（4 碼），排除 ETF、權證等
    if (!/^\d{4}$/.test(code)) continue;
    rows.push({
      code,
      name: clean(String(pick(p, "Name", "CompanyName", "公司名稱") ?? code)),
      date: toIsoDate(pick(p, "Date", "日期")) ?? today(),
      open: parseNum(pick(p, "OpeningPrice", "Open", "開盤")),
      high: parseNum(pick(p, "HighestPrice", "High", "最高")),
      low: parseNum(pick(p, "LowestPrice", "Low", "最低")),
      close: parseNum(pick(p, "ClosingPrice", "Close", "收盤")),
      change: parseNum(pick(p, "Change", "漲跌")),
      volume: parseNum(pick(p, "TradeVolume", "TradingShares", "成交股數")),
      value: parseNum(pick(p, "TradeValue", "TransactionAmount", "成交金額")),
    });
  }
  return rows;
}
