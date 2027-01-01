import { getDb } from "@/lib/data/db";
import type { InstRow } from "@/lib/data/crawler/daily";
import type { QuoteRow } from "@/lib/data/crawler/quotes";

export type Market = "sii" | "otc";
export const MARKETS: Market[] = ["sii", "otc"];
export const MARKET_LABEL: Record<Market, string> = { sii: "上市", otc: "上櫃" };

export interface RevenueRow {
  code: string;
  name: string;
  industry?: string | null;
  year: number;
  month: number;
  revenue: number | null;
  last_month_revenue: number | null;
  last_year_revenue: number | null;
  mom: number | null;
  yoy: number | null;
  cum_revenue: number | null;
  last_year_cum_revenue: number | null;
  cum_yoy: number | null;
  note: string | null;
}

export interface FinancialRow {
  code: string;
  name: string;
  year: number;
  quarter: number;
  revenue: number | null;
  cost: number | null;
  gross_profit: number | null;
  operating_income: number | null;
  non_operating: number | null;
  pretax_income: number | null;
  net_income: number | null;
  net_income_parent: number | null;
  eps: number | null;
}

function upsertCompany(code: string, name: string, market: Market, industry?: string | null) {
  getDb()
    .prepare(
      `INSERT INTO companies (code, name, market, industry) VALUES (@code, @name, @market, @industry)
       ON CONFLICT(code) DO UPDATE SET
         name = excluded.name,
         market = excluded.market,
         industry = COALESCE(excluded.industry, companies.industry),
         updated_at = datetime('now','localtime')`,
    )
    .run({ code, name, market, industry: industry ?? null });
}

export function saveRevenue(rows: RevenueRow[], market: Market, source: string): number {
  const db = getDb();
  const stmt = db.prepare(
    `INSERT INTO monthly_revenue
      (code, year, month, revenue, last_month_revenue, last_year_revenue, mom, yoy,
       cum_revenue, last_year_cum_revenue, cum_yoy, note, source)
     VALUES (@code, @year, @month, @revenue, @last_month_revenue, @last_year_revenue, @mom, @yoy,
       @cum_revenue, @last_year_cum_revenue, @cum_yoy, @note, @source)
     ON CONFLICT(code, year, month) DO UPDATE SET
       revenue = excluded.revenue, last_month_revenue = excluded.last_month_revenue,
       last_year_revenue = excluded.last_year_revenue, mom = excluded.mom, yoy = excluded.yoy,
       cum_revenue = excluded.cum_revenue, last_year_cum_revenue = excluded.last_year_cum_revenue,
       cum_yoy = excluded.cum_yoy, note = excluded.note, source = excluded.source`,
  );
  const tx = db.transaction((list: RevenueRow[]) => {
    for (const r of list) {
      upsertCompany(r.code, r.name, market, r.industry);
      const { name: _n, industry: _i, ...rest } = r;
      stmt.run({ ...rest, source });
    }
  });
  tx(rows);
  return rows.length;
}

export function saveFinancials(rows: FinancialRow[], market: Market, source: string): number {
  const db = getDb();
  const stmt = db.prepare(
    `INSERT INTO financials
      (code, year, quarter, revenue, cost, gross_profit, operating_income, non_operating, pretax_income,
       net_income, net_income_parent, eps, source)
     VALUES (@code, @year, @quarter, @revenue, @cost, @gross_profit, @operating_income, @non_operating, @pretax_income,
       @net_income, @net_income_parent, @eps, @source)
     ON CONFLICT(code, year, quarter) DO UPDATE SET
       revenue = excluded.revenue, cost = excluded.cost, gross_profit = excluded.gross_profit,
       operating_income = excluded.operating_income, non_operating = excluded.non_operating,
       pretax_income = excluded.pretax_income, net_income = excluded.net_income,
       net_income_parent = excluded.net_income_parent, eps = excluded.eps, source = excluded.source`,
  );
  const tx = db.transaction((list: FinancialRow[]) => {
    for (const r of list) {
      upsertCompany(r.code, r.name, market, null);
      const { name: _n, ...rest } = r;
      stmt.run({ ...rest, source });
    }
  });
  tx(rows);
  return rows.length;
}

export function saveQuotes(rows: QuoteRow[], market: Market): number {
  const db = getDb();
  const stmt = db.prepare(
    `INSERT INTO daily_quote (code, date, open, high, low, close, change, volume, value)
     VALUES (@code, @date, @open, @high, @low, @close, @change, @volume, @value)
     ON CONFLICT(code, date) DO UPDATE SET
       open = excluded.open, high = excluded.high, low = excluded.low, close = excluded.close,
       change = excluded.change, volume = excluded.volume, value = COALESCE(excluded.value, daily_quote.value)`,
  );
  const tx = db.transaction((list: QuoteRow[]) => {
    for (const r of list) {
      upsertCompany(r.code, r.name, market, null);
      const { name: _n, ...rest } = r;
      stmt.run({ value: null, ...rest });
    }
  });
  tx(rows);
  return rows.length;
}

export function saveInstitutional(rows: InstRow[]): number {
  const db = getDb();
  const stmt = db.prepare(
    `INSERT INTO institutional (code, date, foreign_net, trust_net, dealer_net, total_net)
     VALUES (@code, @date, @foreign_net, @trust_net, @dealer_net, @total_net)
     ON CONFLICT(code, date) DO UPDATE SET
       foreign_net = excluded.foreign_net, trust_net = excluded.trust_net,
       dealer_net = excluded.dealer_net, total_net = excluded.total_net`,
  );
  db.transaction((list: InstRow[]) => {
    for (const r of list) stmt.run(r);
  })(rows);
  return rows.length;
}

export function logCrawl(
  kind: "revenue" | "financials" | "quotes" | "prices" | "insti" | "margin" | "sbl" | "daytrade" | "qfii" | "statements",
  market: Market,
  period: string,
  status: "ok" | "empty" | "error",
  rows: number,
  message?: string,
) {
  getDb()
    .prepare(
      `INSERT INTO crawl_log (kind, market, period, status, rows, message) VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(kind, market, period, status, rows, message ?? null);
}

export function alreadyCrawled(kind: string, market: Market, period: string): boolean {
  const row = getDb()
    .prepare(
      `SELECT 1 FROM crawl_log WHERE kind = ? AND market = ? AND period = ? AND status = 'ok' AND rows > 0
         AND (message IS NULL OR message <> 'openapi') LIMIT 1`,
    )
    .get(kind, market, period);
  return !!row;
}
