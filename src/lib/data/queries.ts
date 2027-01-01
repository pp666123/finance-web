import { getDb } from "@/lib/data/db";

export interface Company {
  code: string;
  name: string;
  market: string | null;
  industry: string | null;
}

export interface RevenuePoint {
  year: number;
  month: number;
  revenue: number | null;
  mom: number | null;
  yoy: number | null;
  cum_revenue: number | null;
  cum_yoy: number | null;
  note: string | null;
}

export interface QuarterPoint {
  year: number;
  quarter: number;
  label: string;
  /** 單季值（由累計值相減） */
  revenue: number | null;
  gross_profit: number | null;
  operating_income: number | null;
  net_income: number | null;
  net_income_parent: number | null;
  eps: number | null;
  gross_margin: number | null; // %
  operating_margin: number | null; // %
  net_margin: number | null; // %
  /** 年初至今累計 EPS */
  eps_cum: number | null;
}

export function searchCompanies(q: string, limit = 12): Company[] {
  const s = q.trim();
  if (!s) return [];
  return getDb()
    .prepare(
      `SELECT code, name, market, industry FROM companies
       WHERE code LIKE @p OR name LIKE @c
       ORDER BY CASE WHEN code = @s THEN 0 WHEN code LIKE @p THEN 1 ELSE 2 END, code
       LIMIT @limit`,
    )
    .all({ s, p: `${s}%`, c: `%${s}%`, limit }) as Company[];
}

export function getCompany(code: string): Company | undefined {
  return getDb()
    .prepare(`SELECT code, name, market, industry FROM companies WHERE code = ?`)
    .get(code) as Company | undefined;
}

export function getRevenue(code: string): RevenuePoint[] {
  return getDb()
    .prepare(
      `SELECT year, month, revenue, mom, yoy, cum_revenue, cum_yoy, note
       FROM monthly_revenue WHERE code = ? ORDER BY year, month`,
    )
    .all(code) as RevenuePoint[];
}

interface FinRaw {
  year: number;
  quarter: number;
  revenue: number | null;
  gross_profit: number | null;
  operating_income: number | null;
  net_income: number | null;
  net_income_parent: number | null;
  eps: number | null;
}

const sub = (a: number | null | undefined, b: number | null | undefined) =>
  a == null || b == null ? null : a - b;
const pct = (a: number | null, b: number | null) =>
  a == null || b == null || b === 0 ? null : (a / b) * 100;

export function getQuarterly(code: string): QuarterPoint[] {
  const raw = getDb()
    .prepare(
      `SELECT year, quarter, revenue, gross_profit, operating_income, net_income, net_income_parent, eps
       FROM financials WHERE code = ? ORDER BY year, quarter`,
    )
    .all(code) as FinRaw[];
  const byKey = new Map(raw.map((r) => [`${r.year}-${r.quarter}`, r]));

  return raw.map((r) => {
    const prev = r.quarter === 1 ? null : byKey.get(`${r.year}-${r.quarter - 1}`);
    const single = (k: keyof FinRaw) =>
      r.quarter === 1 ? (r[k] as number | null) : prev ? sub(r[k], prev[k]) : null;
    const revenue = single("revenue");
    const gross = single("gross_profit");
    const op = single("operating_income");
    const eps = single("eps");
    const net = single("net_income");
    return {
      year: r.year,
      quarter: r.quarter,
      label: `${r.year}Q${r.quarter}`,
      revenue,
      gross_profit: gross,
      operating_income: op,
      net_income: net,
      net_income_parent: single("net_income_parent"),
      eps: eps == null ? null : Math.round(eps * 100) / 100,
      gross_margin: pct(gross, revenue),
      operating_margin: pct(op, revenue),
      net_margin: pct(net, revenue),
      eps_cum: r.eps,
    };
  });
}

// ---------- 今年 vs 去年 EPS ----------

export interface EpsYoyCell {
  cur: number | null;
  prev: number | null;
  diff: number | null;
  growth: number | null; // %
}
export interface EpsYoy {
  year: number;
  lastQuarter: number;
  quarters: (EpsYoyCell & { quarter: number })[];
  ytd: EpsYoyCell; // 今年累計 vs 去年同期累計
}

const round2 = (v: number | null) => (v == null ? null : Math.round(v * 100) / 100);

function cell(cur: number | null, prev: number | null): EpsYoyCell {
  const diff = cur != null && prev != null ? round2(cur - prev) : null;
  const growth = diff != null && prev ? (diff / Math.abs(prev)) * 100 : null;
  return { cur: round2(cur), prev: round2(prev), diff, growth };
}

export function epsYoy(quarters: QuarterPoint[]): EpsYoy | null {
  const latest = [...quarters].reverse().find((q) => q.eps_cum != null);
  if (!latest) return null;
  const y = latest.year;
  const find = (yr: number, q: number) => quarters.find((x) => x.year === yr && x.quarter === q);
  const rows = [1, 2, 3, 4].map((q) => ({
    quarter: q,
    ...cell(find(y, q)?.eps ?? null, find(y - 1, q)?.eps ?? null),
  }));
  return {
    year: y,
    lastQuarter: latest.quarter,
    quarters: rows,
    ytd: cell(latest.eps_cum, find(y - 1, latest.quarter)?.eps_cum ?? null),
  };
}

// ---------- 指標（本益比等，全部由資料庫資料計算） ----------

export interface Quote {
  date: string;
  close: number | null;
  change: number | null;
}

export function getLatestQuote(code: string): Quote | undefined {
  return getDb()
    .prepare(`SELECT date, close, change FROM daily_quote WHERE code = ? ORDER BY date DESC LIMIT 1`)
    .get(code) as Quote | undefined;
}

export interface Indicators {
  quote: (Quote & { changePct: number | null }) | null;
  ttm: {
    label: string; // 例：2025Q3 ~ 2026Q2
    eps: number;
    revenue: number | null;
    netIncomeParent: number | null;
    grossMargin: number | null;
    operatingMargin: number | null;
    netMargin: number | null;
  } | null;
  pe: number | null;
  earningsYield: number | null; // %
  epsGrowth: number | null; // 今年累計 vs 去年同期 %
  peg: number | null;
  marketCap: number | null; // 千元（估）
  ps: number | null;
  latestQ: QuarterPoint | null;
  sameQLastYear: QuarterPoint | null;
  revenue: {
    ttm: number | null;
    ttmYoy: number | null;
    m3Yoy: number | null;
    latestYoy: number | null;
    cumYoy: number | null;
    yoyStreak: number; // 連續年增（正）或年減（負）月數
    label: string | null;
  };
  peBands: { pe: number; price: number }[];
}

const sumOrNull = (vals: (number | null | undefined)[]) =>
  vals.length && vals.every((v) => v != null) ? vals.reduce<number>((s, v) => s + (v as number), 0) : null;

export function getIndicators(code: string): Indicators {
  const quarters = getQuarterly(code);
  const revenue = getRevenue(code);
  const q = getLatestQuote(code);
  const price = q?.close ?? null;

  // 近四季（連續、都有 EPS）
  const withEps = quarters.filter((x) => x.eps != null);
  const last4 = withEps.slice(-4);
  const consecutive =
    last4.length === 4 &&
    last4.every((x, i) => i === 0 || x.year * 4 + x.quarter === last4[i - 1].year * 4 + last4[i - 1].quarter + 1);
  const ttmEps = consecutive ? sumOrNull(last4.map((x) => x.eps)) : null;
  const ttmRev = consecutive ? sumOrNull(last4.map((x) => x.revenue)) : null;
  const ttmGross = consecutive ? sumOrNull(last4.map((x) => x.gross_profit)) : null;
  const ttmOp = consecutive ? sumOrNull(last4.map((x) => x.operating_income)) : null;
  const ttmNet = consecutive ? sumOrNull(last4.map((x) => x.net_income)) : null;
  const ttmNetParent = consecutive ? sumOrNull(last4.map((x) => x.net_income_parent)) : null;

  const pe = price != null && ttmEps != null && ttmEps > 0 ? price / ttmEps : null;
  const yoy = epsYoy(quarters);
  const epsGrowth = yoy?.ytd.growth ?? null;
  const peg = pe != null && epsGrowth != null && epsGrowth > 0 ? pe / epsGrowth : null;

  // 股數（千股）≈ 歸屬母公司淨利(千元) ÷ EPS；EPS 太小時誤差大就不算
  const shares = ttmNetParent != null && ttmEps != null && Math.abs(ttmEps) >= 0.3 ? ttmNetParent / ttmEps : null;
  const marketCap = shares != null && shares > 0 && price != null ? shares * price : null;
  const ps = marketCap != null && ttmRev ? marketCap / ttmRev : null;

  // 月營收
  const last = revenue.at(-1);
  const r12 = revenue.slice(-12);
  const ttmMonthly = r12.length === 12 ? sumOrNull(r12.map((r) => r.revenue)) : null;
  const find = (y: number, m: number) => revenue.find((r) => r.year === y && r.month === m);
  const prevYearOf = (rs: RevenuePoint[]) => rs.map((r) => find(r.year - 1, r.month)?.revenue ?? null);
  const prev12 = r12.length === 12 ? sumOrNull(prevYearOf(r12)) : null;
  const r3 = revenue.slice(-3);
  const cur3 = r3.length === 3 ? sumOrNull(r3.map((r) => r.revenue)) : null;
  const prev3 = r3.length === 3 ? sumOrNull(prevYearOf(r3)) : null;
  let streak = 0;
  for (let i = revenue.length - 1; i >= 0; i--) {
    const y = revenue[i].yoy;
    if (y == null || y === 0) break;
    if (streak === 0) streak = y > 0 ? 1 : -1;
    else if ((y > 0) === streak > 0) streak += streak > 0 ? 1 : -1;
    else break;
  }

  const latestQ = withEps.at(-1) ?? null;
  return {
    quote: q
      ? {
          ...q,
          changePct:
            q.close != null && q.change != null && q.close - q.change !== 0
              ? (q.change / (q.close - q.change)) * 100
              : null,
        }
      : null,
    ttm:
      ttmEps != null
        ? {
            label: `${last4[0].label} ~ ${last4[3].label}`,
            eps: Math.round(ttmEps * 100) / 100,
            revenue: ttmRev,
            netIncomeParent: ttmNetParent,
            grossMargin: pct(ttmGross, ttmRev),
            operatingMargin: pct(ttmOp, ttmRev),
            netMargin: pct(ttmNet, ttmRev),
          }
        : null,
    pe,
    earningsYield: price && ttmEps != null ? (ttmEps / price) * 100 : null,
    epsGrowth,
    peg,
    marketCap,
    ps,
    latestQ,
    sameQLastYear: latestQ
      ? (quarters.find((x) => x.year === latestQ.year - 1 && x.quarter === latestQ.quarter) ?? null)
      : null,
    revenue: {
      ttm: ttmMonthly,
      ttmYoy: ttmMonthly != null && prev12 ? ((ttmMonthly - prev12) / prev12) * 100 : null,
      m3Yoy: cur3 != null && prev3 ? ((cur3 - prev3) / prev3) * 100 : null,
      latestYoy: last?.yoy ?? null,
      cumYoy: last?.cum_yoy ?? null,
      yoyStreak: streak,
      label: last ? `${last.year}/${String(last.month).padStart(2, "0")}` : null,
    },
    peBands:
      ttmEps != null && ttmEps > 0
        ? [10, 12, 15, 20, 25, 30].map((m) => ({ pe: m, price: Math.round(ttmEps * m * 100) / 100 }))
        : [],
  };
}

// ---------- 歷史股價與法人 ----------

export interface PriceInstPoint {
  date: string;
  close: number | null;
  volume: number | null; // 張
  foreign: number | null; // 張
  trust: number | null;
  dealer: number | null;
  total: number | null;
}

/** 最近 N 個交易日的收盤價與三大法人（由舊到新） */
export function getPriceInst(code: string, days = 120): PriceInstPoint[] {
  const rows = getDb()
    .prepare(
      `SELECT q.date, q.close, q.volume / 1000.0 AS volume,
              i.foreign_net / 1000.0 AS foreign_, i.trust_net / 1000.0 AS trust,
              i.dealer_net / 1000.0 AS dealer, i.total_net / 1000.0 AS total
       FROM daily_quote q LEFT JOIN institutional i ON i.code = q.code AND i.date = q.date
       WHERE q.code = ? ORDER BY q.date DESC LIMIT ?`,
    )
    .all(code, days) as (Omit<PriceInstPoint, "foreign"> & { foreign_: number | null })[];
  return rows.reverse().map(({ foreign_, ...r }) => ({ ...r, foreign: foreign_ }));
}

export interface Momentum {
  days: number;
  ret5: number | null;
  ret20: number | null;
  ret60: number | null;
  ret120: number | null;
  fromHigh: number | null;
  high: number | null;
  ma20: number | null;
  ma60: number | null;
  volRatio: number | null;
  instDays: number;
  foreign5: number | null;
  foreign20: number | null;
  trust5: number | null;
  trust20: number | null;
  inst20: number | null;
  foreignBuyDays10: number | null;
  trustBuyDays10: number | null;
}

export function getMomentum(code: string): Momentum {
  const p = getPriceInst(code, 250).filter((x) => x.close != null);
  const last = p.at(-1)?.close ?? null;
  const back = (n: number) => (p.length > n ? p[p.length - 1 - n].close : null);
  const ret = (n: number) => {
    const b = back(n);
    return last != null && b ? (last / b - 1) * 100 : null;
  };
  const avg = (arr: (number | null)[]) => {
    const v = arr.filter((x): x is number => x != null);
    return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
  };
  const high = p.length ? Math.max(...p.map((x) => x.close as number)) : null;
  const vol20 = avg(p.slice(-21, -1).map((x) => x.volume));
  const inst = p.filter((x) => x.total != null || x.foreign != null);
  const sum = (arr: PriceInstPoint[], k: "foreign" | "trust" | "total") =>
    arr.length ? arr.reduce((s, x) => s + (x[k] ?? 0), 0) : null;
  const last10 = inst.slice(-10);
  return {
    days: p.length,
    ret5: ret(5),
    ret20: ret(20),
    ret60: ret(60),
    ret120: ret(120),
    fromHigh: last != null && high ? (last / high - 1) * 100 : null,
    high,
    ma20: p.length >= 20 ? avg(p.slice(-20).map((x) => x.close)) : null,
    ma60: p.length >= 60 ? avg(p.slice(-60).map((x) => x.close)) : null,
    volRatio: vol20 && p.at(-1)?.volume != null ? (p.at(-1)!.volume as number) / vol20 : null,
    instDays: inst.length,
    foreign5: sum(inst.slice(-5), "foreign"),
    foreign20: sum(inst.slice(-20), "foreign"),
    trust5: sum(inst.slice(-5), "trust"),
    trust20: sum(inst.slice(-20), "trust"),
    inst20: sum(inst.slice(-20), "total"),
    foreignBuyDays10: last10.length ? last10.filter((x) => (x.foreign ?? 0) > 0).length : null,
    trustBuyDays10: last10.length ? last10.filter((x) => (x.trust ?? 0) > 0).length : null,
  };
}

export interface EpsRankRow {
  code: string;
  name: string;
  industry: string | null;
  cur: number;
  prev: number;
  diff: number;
}

/** 可以看排行的季度（新到舊）；prev = 去年同季也有資料，可以算年增 */
export function finPeriods(): { year: number; quarter: number; n: number; prev: boolean }[] {
  const rows = getDb()
    .prepare(
      `SELECT year, quarter, COUNT(*) AS n FROM financials GROUP BY year, quarter
       HAVING COUNT(*) >= 200 ORDER BY year DESC, quarter DESC`,
    )
    .all() as { year: number; quarter: number; n: number }[];
  const have = new Set(rows.map((r) => r.year * 4 + r.quarter));
  return rows.map((r) => ({ ...r, prev: have.has((r.year - 1) * 4 + r.quarter) }));
}

/** 今年累計 EPS vs 去年同期累計 EPS，依差異排序 */
export function epsRanking(period: { year: number; quarter: number }, limit = 50): EpsRankRow[] {
  return getDb()
    .prepare(
      `SELECT f.code, c.name, c.industry, f.eps AS cur, p.eps AS prev, ROUND(f.eps - p.eps, 2) AS diff
       FROM financials f
       JOIN financials p ON p.code = f.code AND p.year = f.year - 1 AND p.quarter = f.quarter
       JOIN companies c ON c.code = f.code
       WHERE f.year = ? AND f.quarter = ? AND f.eps IS NOT NULL AND p.eps IS NOT NULL
       ORDER BY diff DESC LIMIT ?`,
    )
    .all(period.year, period.quarter, limit) as EpsRankRow[];
}

export interface EpsLevelRow {
  code: string;
  name: string;
  industry: string | null;
  q_eps: number; // 最新一季單季 EPS
  q_eps_ly: number | null; // 去年同季單季 EPS
  ttm_eps: number | null; // 近四季合計（四季都有才算）
  ytd_eps: number | null; // 今年累計
  close: number | null;
  pe: number | null; // 收盤價 ÷ 近四季 EPS
}

/** EPS 排行：以最新一季為準，列出單季、近四季、今年累計 EPS 與本益比（排序在前端） */
export function epsLevelRanking(period: { year: number; quarter: number }): EpsLevelRow[] {
  const idx = period.year * 4 + period.quarter;
  return getDb()
    .prepare(
      `WITH q AS (
         SELECT code, year * 4 + quarter AS i, eps, eps_cum FROM v_financials_quarter
         WHERE year * 4 + quarter BETWEEN ? AND ? AND eps IS NOT NULL
       ),
       lastp AS (SELECT MAX(date) d FROM daily_quote WHERE code = '0050'),
       px AS (
         SELECT code, close FROM daily_quote WHERE date = (SELECT d FROM lastp) AND close IS NOT NULL
       ),
       agg AS (
         SELECT code,
           MAX(CASE WHEN i = ? THEN eps END) AS q_eps,
           MAX(CASE WHEN i = ? THEN eps END) AS q_eps_ly,
           MAX(CASE WHEN i = ? THEN eps_cum END) AS ytd_eps,
           CASE WHEN COUNT(CASE WHEN i > ? THEN 1 END) = 4 THEN ROUND(SUM(CASE WHEN i > ? THEN eps END), 2) END AS ttm_eps
         FROM q GROUP BY code
       )
       SELECT a.code, c.name, c.industry, a.q_eps, a.q_eps_ly, a.ttm_eps, a.ytd_eps, px.close,
              CASE WHEN a.ttm_eps > 0 AND px.close IS NOT NULL THEN ROUND(px.close / a.ttm_eps, 1) END AS pe
       FROM agg a JOIN companies c ON c.code = a.code LEFT JOIN px ON px.code = a.code
       WHERE a.q_eps IS NOT NULL`,
    )
    .all(idx - 4, idx, idx, idx - 4, idx, idx - 4, idx - 4) as EpsLevelRow[];
}

export interface RankRow {
  code: string;
  name: string;
  market: string | null;
  industry: string | null;
  revenue: number;
  yoy: number | null;
  mom: number | null;
  cum_yoy: number | null;
}

/** 可以看排行的月份（新到舊），n = 已公布的家數 */
export function revenuePeriods(): { year: number; month: number; n: number }[] {
  // 取「有足夠多公司公布」的月份，避免月初只有少數公司時排行失真
  return getDb()
    .prepare(
      `SELECT year, month, COUNT(*) AS n FROM monthly_revenue GROUP BY year, month
       HAVING COUNT(*) >= 200 ORDER BY year DESC, month DESC`,
    )
    .all() as { year: number; month: number; n: number }[];
}

export type RankSort = "yoy" | "revenue" | "cum_yoy";

export function revenueRanking(
  period: { year: number; month: number },
  sort: RankSort,
  minRevenue = 100_000, // 千元 = 1 億
  limit = 50,
): RankRow[] {
  const order =
    sort === "revenue" ? "r.revenue DESC" : sort === "cum_yoy" ? "r.cum_yoy DESC" : "r.yoy DESC";
  return getDb()
    .prepare(
      `SELECT r.code, c.name, c.market, c.industry, r.revenue, r.yoy, r.mom, r.cum_yoy
       FROM monthly_revenue r JOIN companies c ON c.code = r.code
       WHERE r.year = ? AND r.month = ? AND r.revenue >= ?
         -- 去年同月營收太小時年增率會失真（例如建設股），一併要求去年同月也達門檻
         AND COALESCE(r.last_year_revenue, 0) >= ?
         AND ${sort === "revenue" ? "1" : `r.${sort} IS NOT NULL`}
       ORDER BY ${order} LIMIT ?`,
    )
    .all(period.year, period.month, minRevenue, minRevenue, limit) as RankRow[];
}

export interface DbStats {
  companies: number;
  revenueRows: number;
  financialRows: number;
  revenueFrom: string | null;
  revenueTo: string | null;
  finFrom: string | null;
  finTo: string | null;
  lastCrawl: string | null;
  quoteDate: string | null;
}

export function getStats(): DbStats {
  const db = getDb();
  const one = <T>(sql: string) => db.prepare(sql).get() as T;
  const r = one<{ n: number; lo: string | null; hi: string | null }>(
    `SELECT COUNT(*) n, MIN(printf('%04d-%02d', year, month)) lo, MAX(printf('%04d-%02d', year, month)) hi FROM monthly_revenue`,
  );
  const f = one<{ n: number; lo: string | null; hi: string | null }>(
    `SELECT COUNT(*) n, MIN(printf('%04dQ%d', year, quarter)) lo, MAX(printf('%04dQ%d', year, quarter)) hi FROM financials`,
  );
  return {
    companies: one<{ n: number }>(`SELECT COUNT(*) n FROM companies`).n,
    revenueRows: r.n,
    financialRows: f.n,
    revenueFrom: r.lo,
    revenueTo: r.hi,
    finFrom: f.lo,
    finTo: f.hi,
    lastCrawl: one<{ t: string | null }>(`SELECT MAX(created_at) t FROM crawl_log WHERE status = 'ok'`).t,
    quoteDate: one<{ d: string | null }>(`SELECT MAX(date) d FROM daily_quote`).d,
  };
}
