/**
 * 回測引擎
 *
 * 避免「偷看未來」（look-ahead bias）：每個換股日只使用當天已公布的資料
 *   - 月營收：Y 年 M 月的營收，最晚 M+1 月 10 日公布 → 11 日起才可用
 *   - 季報：Q1 5/15、Q2 8/14、Q3 11/14、Q4 隔年 3/31 之後才可用
 *   - 股價、法人：只用換股日（含）以前的資料
 * 以換股日收盤價買進、下一個換股日收盤價賣出，等權重持有。
 * 交易成本：每次換股依換手比例扣 0.585%（手續費 0.1425% × 2 + 證交稅 0.3%）。
 */
import { getDb } from "@/lib/data/db";

// ---------- 可用的篩選欄位 ----------

export interface FieldDef {
  key: string;
  label: string;
  unit: string;
  group: string;
  desc: string;
}

export const FIELDS: FieldDef[] = [
  { key: "close", label: "收盤價", unit: "元", group: "股價", desc: "換股日收盤價" },
  { key: "avg_value_20d", label: "20 日均成交金額", unit: "億", group: "股價", desc: "流動性，建議至少 0.5 億，避免買不到或賣不掉" },
  { key: "ret_5d", label: "近 5 日漲跌", unit: "%", group: "股價", desc: "" },
  { key: "ret_20d", label: "近 20 日漲跌", unit: "%", group: "股價", desc: "約一個月" },
  { key: "ret_60d", label: "近 60 日漲跌", unit: "%", group: "股價", desc: "約一季" },
  { key: "from_high", label: "距一年高點", unit: "%", group: "股價", desc: "負數，越接近 0 越強勢（資料不足一年時用現有期間）" },
  { key: "above_ma20", label: "站上月線", unit: "1=是", group: "股價", desc: "收盤價 ≥ 20 日均價為 1，否則 0" },
  { key: "above_ma60", label: "站上季線", unit: "1=是", group: "股價", desc: "收盤價 ≥ 60 日均價為 1，否則 0" },
  { key: "volume_ratio", label: "量比", unit: "倍", group: "股價", desc: "當日成交量 ÷ 前 20 日均量" },
  { key: "foreign_5d", label: "外資近 5 日", unit: "張", group: "籌碼", desc: "外資買賣超合計" },
  { key: "foreign_20d", label: "外資近 20 日", unit: "張", group: "籌碼", desc: "" },
  { key: "trust_5d", label: "投信近 5 日", unit: "張", group: "籌碼", desc: "" },
  { key: "trust_20d", label: "投信近 20 日", unit: "張", group: "籌碼", desc: "" },
  { key: "foreign_20d_ratio", label: "外資 20 日買超比", unit: "%", group: "籌碼", desc: "外資 20 日買超 ÷ 20 日成交量" },
  { key: "trust_20d_ratio", label: "投信 20 日買超比", unit: "%", group: "籌碼", desc: "投信 20 日買超 ÷ 20 日成交量" },
  { key: "foreign_buy_days_10", label: "外資近 10 日買超天數", unit: "天", group: "籌碼", desc: "" },
  { key: "trust_buy_days_10", label: "投信近 10 日買超天數", unit: "天", group: "籌碼", desc: "" },
  { key: "rev_yoy", label: "月營收年增", unit: "%", group: "營收", desc: "換股日已公布的最新月份" },
  { key: "rev_mom", label: "月營收月增", unit: "%", group: "營收", desc: "" },
  { key: "rev_3m_yoy", label: "近 3 月營收年增", unit: "%", group: "營收", desc: "近 3 個月合計對比去年同期" },
  { key: "rev_cum_yoy", label: "累計營收年增", unit: "%", group: "營收", desc: "" },
  { key: "rev_yoy_streak", label: "營收連續年增月數", unit: "月", group: "營收", desc: "月營收年增 > 0 連續幾個月" },
  { key: "ttm_eps", label: "近四季 EPS", unit: "元", group: "獲利", desc: "換股日已公布的最近四季" },
  { key: "pe", label: "本益比", unit: "倍", group: "獲利", desc: "收盤價 ÷ 近四季 EPS（EPS ≤ 0 時無值）" },
  { key: "core_pe", label: "本業本益比", unit: "倍", group: "獲利", desc: "排除業外影響" },
  { key: "eps_ytd_growth", label: "累計 EPS 年增", unit: "%", group: "獲利", desc: "最新已公布季度的累計 EPS 對比去年同期" },
  { key: "gross_margin", label: "近四季毛利率", unit: "%", group: "獲利", desc: "" },
  { key: "operating_margin", label: "近四季營益率", unit: "%", group: "獲利", desc: "" },
  { key: "non_op_ratio", label: "業外佔比", unit: "%", group: "獲利", desc: "業外損益 ÷ 稅前淨利" },
];
const FIELD_KEYS = new Set(FIELDS.map((f) => f.key));

export type Op = ">" | ">=" | "<" | "<=" | "=";
export interface Strategy {
  name?: string;
  filters: { field: string; op: Op; value: number }[];
  sort: { field: string; dir: "desc" | "asc" };
  top: number;
  rebalance: "monthly" | "biweekly" | "weekly";
  start?: string;
  end?: string;
}

export function validateStrategy(s: Strategy): string | null {
  if (!s || !Array.isArray(s.filters)) return "策略格式錯誤：缺少 filters";
  for (const f of s.filters) {
    if (!FIELD_KEYS.has(f.field)) return `不認識的欄位：${f.field}`;
    if (![">", ">=", "<", "<=", "="].includes(f.op)) return `不認識的比較符號：${f.op}`;
    if (!Number.isFinite(Number(f.value))) return `${f.field} 的數值不正確`;
  }
  if (!s.sort || !FIELD_KEYS.has(s.sort.field)) return `排序欄位不正確：${s.sort?.field}`;
  if (!(s.top >= 1 && s.top <= 100)) return "持股檔數要在 1～100 之間";
  if (!["monthly", "biweekly", "weekly"].includes(s.rebalance)) return "換股頻率要是 monthly、biweekly 或 weekly";
  return null;
}

// ---------- 載入資料（快取到資料有更新為止） ----------

interface PriceSeries {
  dates: string[];
  close: number[];
  vol: number[];
  value: number[];
}
interface InstSeries {
  dates: string[];
  foreign: (number | null)[];
  trust: (number | null)[];
  total: (number | null)[];
}
interface RevRow {
  y: number;
  m: number;
  revenue: number | null;
  yoy: number | null;
  mom: number | null;
  cum_yoy: number | null;
}
interface FinRow {
  y: number;
  q: number;
  revenue: number | null;
  gross_profit: number | null;
  operating_income: number | null;
  pretax_income: number | null;
  non_operating: number | null;
  eps: number | null;
  eps_cum: number | null;
}
interface Dataset {
  version: string;
  tradingDates: string[];
  names: Map<string, { name: string; industry: string | null }>;
  prices: Map<string, PriceSeries>;
  inst: Map<string, InstSeries>;
  rev: Map<string, RevRow[]>;
  fin: Map<string, FinRow[]>;
}

let cache: Dataset | null = null;

function dataVersion(): string {
  const r = getDb()
    .prepare(`SELECT MAX(created_at) AS t, COUNT(*) AS n FROM crawl_log WHERE status = 'ok'`)
    .get() as { t: string | null; n: number };
  return `${r.t}-${r.n}`;
}

function group<T extends { code: string }, R>(rows: T[], map: (r: T) => R): Map<string, R[]> {
  const out = new Map<string, R[]>();
  for (const r of rows) {
    let arr = out.get(r.code);
    if (!arr) out.set(r.code, (arr = []));
    arr.push(map(r));
  }
  return out;
}

function loadDataset(): Dataset {
  const version = dataVersion();
  if (cache && cache.version === version) return cache;
  const db = getDb();

  const names = new Map(
    (db.prepare(`SELECT code, name, industry FROM companies`).all() as { code: string; name: string; industry: string | null }[]).map(
      (c) => [c.code, { name: c.name, industry: c.industry }],
    ),
  );

  const prices = new Map<string, PriceSeries>();
  for (const r of db
    .prepare(`SELECT code, date, close, volume, value FROM daily_quote WHERE close IS NOT NULL ORDER BY code, date`)
    .iterate() as Iterable<{ code: string; date: string; close: number; volume: number | null; value: number | null }>) {
    let s = prices.get(r.code);
    if (!s) prices.set(r.code, (s = { dates: [], close: [], vol: [], value: [] }));
    s.dates.push(r.date);
    s.close.push(r.close);
    s.vol.push(r.volume ?? 0);
    s.value.push(r.value ?? (r.volume ?? 0) * r.close);
  }

  const inst = new Map<string, InstSeries>();
  for (const r of db
    .prepare(`SELECT code, date, foreign_net, trust_net, total_net FROM institutional ORDER BY code, date`)
    .iterate() as Iterable<{ code: string; date: string; foreign_net: number | null; trust_net: number | null; total_net: number | null }>) {
    let s = inst.get(r.code);
    if (!s) inst.set(r.code, (s = { dates: [], foreign: [], trust: [], total: [] }));
    s.dates.push(r.date);
    s.foreign.push(r.foreign_net);
    s.trust.push(r.trust_net);
    s.total.push(r.total_net);
  }

  const rev = group(
    db
      .prepare(`SELECT code, year, month, revenue, yoy, mom, cum_yoy FROM monthly_revenue ORDER BY code, year, month`)
      .all() as { code: string; year: number; month: number; revenue: number | null; yoy: number | null; mom: number | null; cum_yoy: number | null }[],
    (r) => ({ y: r.year, m: r.month, revenue: r.revenue, yoy: r.yoy, mom: r.mom, cum_yoy: r.cum_yoy }),
  );

  const fin = group(
    db
      .prepare(
        `SELECT code, year, quarter, revenue, gross_profit, operating_income, pretax_income, non_operating, eps, eps_cum
         FROM v_financials_quarter ORDER BY code, year, quarter`,
      )
      .all() as (Omit<FinRow, "y" | "q"> & { code: string; year: number; quarter: number })[],
    (r) => ({
      y: r.year,
      q: r.quarter,
      revenue: r.revenue,
      gross_profit: r.gross_profit,
      operating_income: r.operating_income,
      pretax_income: r.pretax_income,
      non_operating: r.non_operating,
      eps: r.eps,
      eps_cum: r.eps_cum,
    }),
  );

  // 交易日：至少 300 家有收盤價的日子
  const tradingDates = (
    db
      .prepare(`SELECT date FROM daily_quote WHERE close IS NOT NULL GROUP BY date HAVING COUNT(*) >= 300 ORDER BY date`)
      .all() as { date: string }[]
  ).map((r) => r.date);

  cache = { version, tradingDates, names, prices, inst, rev, fin };
  return cache;
}

// ---------- 換股日當天可用的指標 ----------

/** 最後一個 <= d 的索引，沒有則 -1 */
function lastIdx(dates: string[], d: string): number {
  let lo = 0;
  let hi = dates.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid] <= d) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** 月營收公布期限的隔天 */
const revAvailable = (y: number, m: number) => (m === 12 ? `${y + 1}-01-11` : `${y}-${pad(m + 1)}-11`);
/** 季報法定期限的隔天 */
const finAvailable = (y: number, q: number) =>
  q === 1 ? `${y}-05-16` : q === 2 ? `${y}-08-15` : q === 3 ? `${y}-11-15` : `${y + 1}-04-01`;

const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);
const avg = (a: number[]) => (a.length ? sum(a) / a.length : null);

export type Metrics = Record<string, number | null>;

function metricsAt(ds: Dataset, code: string, d: string): Metrics | null {
  const p = ds.prices.get(code);
  if (!p) return null;
  const i = lastIdx(p.dates, d);
  if (i < 0 || p.dates[i] !== d) return null; // 換股日當天要有成交才能買
  const close = p.close[i];
  const ret = (n: number) => (i >= n ? (close / p.close[i - n] - 1) * 100 : null);
  const win = (arr: number[], n: number) => arr.slice(Math.max(0, i - n + 1), i + 1);
  const ma20 = i >= 19 ? avg(win(p.close, 20)) : null;
  const ma60 = i >= 59 ? avg(win(p.close, 60)) : null;
  const prevVol = i >= 20 ? avg(p.vol.slice(i - 20, i)) : null;
  const vol20Lots = sum(win(p.vol, 20)) / 1000;

  const m: Metrics = {
    close,
    avg_value_20d: (avg(win(p.value, 20)) ?? 0) / 1e8,
    ret_5d: ret(5),
    ret_20d: ret(20),
    ret_60d: ret(60),
    from_high: (close / Math.max(...win(p.close, 240)) - 1) * 100,
    above_ma20: ma20 == null ? null : close >= ma20 ? 1 : 0,
    above_ma60: ma60 == null ? null : close >= ma60 ? 1 : 0,
    volume_ratio: prevVol ? p.vol[i] / prevVol : null,
  };

  // 法人
  const s = ds.inst.get(code);
  const j = s ? lastIdx(s.dates, d) : -1;
  const lots = (arr: (number | null)[] | undefined, n: number) => {
    if (!s || !arr || j < 0) return null;
    const w = arr.slice(Math.max(0, j - n + 1), j + 1);
    return w.some((x) => x != null) ? sum(w.map((x) => x ?? 0)) / 1000 : null;
  };
  const days = (arr: (number | null)[] | undefined) =>
    !s || !arr || j < 0 || !arr.slice(Math.max(0, j - 9), j + 1).some((x) => x != null)
      ? null
      : arr.slice(Math.max(0, j - 9), j + 1).filter((x) => (x ?? 0) > 0).length;
  m.foreign_5d = lots(s?.foreign, 5);
  m.foreign_20d = lots(s?.foreign, 20);
  m.trust_5d = lots(s?.trust, 5);
  m.trust_20d = lots(s?.trust, 20);
  m.foreign_20d_ratio = m.foreign_20d != null && vol20Lots ? (m.foreign_20d / vol20Lots) * 100 : null;
  m.trust_20d_ratio = m.trust_20d != null && vol20Lots ? (m.trust_20d / vol20Lots) * 100 : null;
  m.foreign_buy_days_10 = days(s?.foreign);
  m.trust_buy_days_10 = days(s?.trust);

  // 月營收（只用已公布的）
  const rv = ds.rev.get(code) ?? [];
  let k = rv.length - 1;
  while (k >= 0 && revAvailable(rv[k].y, rv[k].m) > d) k--;
  if (k >= 0) {
    const r = rv[k];
    m.rev_yoy = r.yoy;
    m.rev_mom = r.mom;
    m.rev_cum_yoy = r.cum_yoy;
    const find = (y: number, mm: number) => rv.find((x) => x.y === y && x.m === mm);
    const last3 = [0, 1, 2].map((b) => {
      const t = r.y * 12 + (r.m - 1) - b;
      return find(Math.floor(t / 12), (t % 12) + 1);
    });
    const prev3 = last3.map((x) => (x ? find(x.y - 1, x.m) : undefined));
    const cur = last3.every((x) => x?.revenue != null) ? sum(last3.map((x) => x!.revenue!)) : null;
    const prv = prev3.every((x) => x?.revenue != null) ? sum(prev3.map((x) => x!.revenue!)) : null;
    m.rev_3m_yoy = cur != null && prv ? ((cur - prv) / prv) * 100 : null;
    let streak = 0;
    for (let t = k; t >= 0 && (rv[t].yoy ?? 0) > 0; t--) streak++;
    m.rev_yoy_streak = streak;
  } else {
    m.rev_yoy = m.rev_mom = m.rev_cum_yoy = m.rev_3m_yoy = m.rev_yoy_streak = null;
  }

  // 季報（只用已公布的）
  const fq = (ds.fin.get(code) ?? []).filter((x) => finAvailable(x.y, x.q) <= d);
  const last4 = fq.slice(-4);
  const consecutive =
    last4.length === 4 && last4.every((x, n) => n === 0 || x.y * 4 + x.q === last4[n - 1].y * 4 + last4[n - 1].q + 1);
  const all = <K extends keyof FinRow>(key: K) => last4.every((x) => x[key] != null);
  const tsum = (key: keyof FinRow) => sum(last4.map((x) => Number(x[key])));
  m.ttm_eps = consecutive && all("eps") ? tsum("eps") : null;
  m.pe = m.ttm_eps != null && m.ttm_eps > 0 ? close / m.ttm_eps : null;
  const rev4 = consecutive && all("revenue") ? tsum("revenue") : null;
  m.gross_margin = rev4 && all("gross_profit") ? (tsum("gross_profit") / rev4) * 100 : null;
  m.operating_margin = rev4 && all("operating_income") ? (tsum("operating_income") / rev4) * 100 : null;
  const pretax = consecutive && all("pretax_income") ? tsum("pretax_income") : null;
  m.non_op_ratio = pretax && pretax > 0 && all("non_operating") ? (tsum("non_operating") / pretax) * 100 : null;
  const op = consecutive && all("operating_income") ? tsum("operating_income") : null;
  const coreEps = m.ttm_eps != null && pretax && pretax > 0 && op != null ? (m.ttm_eps * op) / pretax : null;
  m.core_pe = coreEps != null && coreEps > 0 ? close / coreEps : null;
  const lq = fq.at(-1);
  const ly = lq ? (ds.fin.get(code) ?? []).find((x) => x.y === lq.y - 1 && x.q === lq.q) : undefined;
  m.eps_ytd_growth =
    lq?.eps_cum != null && ly?.eps_cum != null && ly.eps_cum !== 0
      ? ((lq.eps_cum - ly.eps_cum) / Math.abs(ly.eps_cum)) * 100
      : null;
  return m;
}

function pass(m: Metrics, f: Strategy["filters"][number]): boolean {
  const v = m[f.field];
  if (v == null || !Number.isFinite(v)) return false;
  const x = Number(f.value);
  switch (f.op) {
    case ">":
      return v > x;
    case ">=":
      return v >= x;
    case "<":
      return v < x;
    case "<=":
      return v <= x;
    case "=":
      return Math.abs(v - x) < 1e-9;
  }
}

export interface Pick {
  code: string;
  name: string;
  industry: string | null;
  metrics: Metrics;
}

function select(ds: Dataset, s: Strategy, d: string): Pick[] {
  const out: Pick[] = [];
  for (const code of ds.prices.keys()) {
    const m = metricsAt(ds, code, d);
    if (!m || !s.filters.every((f) => pass(m, f))) continue;
    if (m[s.sort.field] == null) continue;
    const meta = ds.names.get(code);
    out.push({ code, name: meta?.name ?? code, industry: meta?.industry ?? null, metrics: m });
  }
  const dir = s.sort.dir === "asc" ? 1 : -1;
  out.sort((a, b) => (Number(a.metrics[s.sort.field]) - Number(b.metrics[s.sort.field])) * dir);
  return out.slice(0, s.top);
}

/** 目前（最新交易日）符合條件的股票 */
export function currentPicks(s: Strategy): { date: string | null; picks: Pick[] } {
  const ds = loadDataset();
  const d = ds.tradingDates.at(-1) ?? null;
  return { date: d, picks: d ? select(ds, s, d) : [] };
}

// ---------- 回測 ----------

function rebalanceDates(ds: Dataset, s: Strategy): string[] {
  // 至少要有 60 個交易日的歷史，動能指標才算得出來
  const start = s.start ?? ds.tradingDates[Math.min(60, ds.tradingDates.length - 1)];
  const end = s.end ?? ds.tradingDates.at(-1)!;
  const td = ds.tradingDates.filter((d) => d >= start && d <= end);
  if (s.rebalance === "monthly") {
    const out: string[] = [];
    let lastMonth = "";
    for (const d of td) {
      const ym = d.slice(0, 7);
      if (ym !== lastMonth && Number(d.slice(8)) >= 11) {
        out.push(d);
        lastMonth = ym;
      }
    }
    return out;
  }
  const step = s.rebalance === "weekly" ? 5 : 10;
  return td.filter((_, n) => n % step === 0);
}

const COST = 0.001425 * 2 + 0.003;

function priceOn(ds: Dataset, code: string, d: string): number | null {
  const p = ds.prices.get(code);
  if (!p) return null;
  const i = lastIdx(p.dates, d);
  return i >= 0 ? p.close[i] : null; // 停牌時用最後一個收盤價
}

export interface PeriodResult {
  start: string;
  end: string;
  ongoing: boolean;
  picks: { code: string; name: string; ret: number | null }[];
  ret: number; // %，已扣成本
  benchmark: number | null; // %
  marketAvg: number | null; // %
  turnover: number;
}

export interface BacktestResult {
  strategy: Strategy;
  periods: PeriodResult[];
  equity: { date: string; strategy: number; benchmark: number | null; market: number | null }[];
  stats: {
    periods: number;
    totalReturn: number;
    benchmarkReturn: number | null;
    marketReturn: number | null;
    annualized: number | null;
    maxDrawdown: number;
    winRateVsMarket: number | null;
    avgPicks: number;
    days: number;
  };
  benchmarkName: string | null;
  warnings: string[];
}

export function runBacktest(s: Strategy): BacktestResult {
  const err = validateStrategy(s);
  if (err) throw new Error(err);
  const ds = loadDataset();
  const warnings: string[] = [];
  const dates = rebalanceDates(ds, s);
  if (dates.length < 2) throw new Error("可回測的期間太短，至少需要 2 個換股日。請先抓更長的歷史股價。");
  // 有設結束日：最後一期持有到結束日（含）前最後一個交易日
  const last = (s.end ? ds.tradingDates.filter((d) => d <= s.end!).at(-1) : null) ?? ds.tradingDates.at(-1)!;
  const bench = ds.prices.has("0050") ? "0050" : null;

  const periods: PeriodResult[] = [];
  let prev = new Set<string>();
  for (let n = 0; n < dates.length; n++) {
    const d = dates[n];
    const exit = dates[n + 1] ?? last;
    if (exit <= d) break;
    const picks = select(ds, s, d);
    const rets = picks.map((p) => {
      const out = priceOn(ds, p.code, exit);
      return { code: p.code, name: p.name, ret: out != null ? (out / Number(p.metrics.close) - 1) * 100 : null };
    });
    const valid = rets.filter((r) => r.ret != null).map((r) => r.ret!);
    const now = new Set(picks.map((p) => p.code));
    const changed = picks.length ? [...now].filter((c) => !prev.has(c)).length / picks.length : 0;
    const gross = valid.length ? sum(valid) / valid.length : 0;
    // 沒有選到股票時視為持有現金
    const ret = picks.length ? gross - changed * COST * 100 : 0;
    prev = now;

    const bIn = bench ? priceOn(ds, bench, d) : null;
    const bOut = bench ? priceOn(ds, bench, exit) : null;
    let mkt: number[] = [];
    for (const [code, p] of ds.prices) {
      const i = lastIdx(p.dates, d);
      if (i < 0 || p.dates[i] !== d) continue;
      const o = priceOn(ds, code, exit);
      if (o != null) mkt.push((o / p.close[i] - 1) * 100);
    }
    // 排除極端值（資料錯誤或減資）
    mkt = mkt.filter((x) => x > -90 && x < 500);
    periods.push({
      start: d,
      end: exit,
      ongoing: !dates[n + 1],
      picks: rets,
      ret,
      benchmark: bIn && bOut ? (bOut / bIn - 1) * 100 : null,
      marketAvg: mkt.length ? sum(mkt) / mkt.length : null,
      turnover: changed,
    });
  }

  // 淨值曲線
  let eq = 1;
  let be = 1;
  let me = 1;
  let peak = 1;
  let mdd = 0;
  const equity: BacktestResult["equity"] = [{ date: periods[0].start, strategy: 0, benchmark: bench ? 0 : null, market: 0 }];
  for (const p of periods) {
    eq *= 1 + p.ret / 100;
    if (p.benchmark != null) be *= 1 + p.benchmark / 100;
    if (p.marketAvg != null) me *= 1 + p.marketAvg / 100;
    peak = Math.max(peak, eq);
    mdd = Math.min(mdd, eq / peak - 1);
    equity.push({
      date: p.end,
      strategy: (eq - 1) * 100,
      benchmark: bench ? (be - 1) * 100 : null,
      market: (me - 1) * 100,
    });
  }
  const days =
    (new Date(periods.at(-1)!.end).getTime() - new Date(periods[0].start).getTime()) / 86_400_000;
  const withMkt = periods.filter((p) => p.marketAvg != null);
  const avgPicks = sum(periods.map((p) => p.picks.length)) / periods.length;

  if (days < 180) warnings.push(`回測期間只有 ${Math.round(days)} 天，結果參考性有限。可抓更長的歷史股價與財報再回測。`);
  if (avgPicks < Math.min(5, s.top)) warnings.push(`平均每期只選到 ${avgPicks.toFixed(1)} 檔，條件可能太嚴，結果容易受個股影響。`);
  if (periods.some((p) => p.picks.length === 0)) warnings.push("有些期間沒有任何股票符合條件，那幾期視為持有現金。");
  if (!s.filters.some((f) => f.field === "avg_value_20d"))
    warnings.push("沒有設定成交金額門檻，可能選到很難買賣的冷門股，建議加上「20 日均成交金額 ≥ 0.5 億」。");

  return {
    strategy: s,
    periods,
    equity,
    stats: {
      periods: periods.length,
      totalReturn: (eq - 1) * 100,
      benchmarkReturn: bench ? (be - 1) * 100 : null,
      marketReturn: (me - 1) * 100,
      annualized: days >= 60 ? (Math.pow(eq, 365 / days) - 1) * 100 : null,
      maxDrawdown: mdd * 100,
      winRateVsMarket: withMkt.length ? (withMkt.filter((p) => p.ret > p.marketAvg!).length / withMkt.length) * 100 : null,
      avgPicks,
      days: Math.round(days),
    },
    benchmarkName: bench ? "0050 元大台灣50" : null,
    warnings,
  };
}

/** 給 AI 的欄位說明 */
export function fieldDictionary(): string {
  return FIELDS.map((f) => `- ${f.key}：${f.label}（${f.unit}）${f.desc ? `，${f.desc}` : ""}`).join("\n");
}

// ---------- 儲存的策略 ----------

export interface SavedStrategy {
  id: number;
  name: string;
  strategy: Strategy;
  note: string | null;
  created_at: string;
  updated_at: string;
}

export function listStrategies(): SavedStrategy[] {
  return (
    getDb().prepare(`SELECT * FROM strategies ORDER BY updated_at DESC`).all() as (Omit<SavedStrategy, "strategy"> & {
      strategy: string;
    })[]
  ).map((r) => ({ ...r, strategy: JSON.parse(r.strategy) as Strategy }));
}

export function saveStrategy(name: string, s: Strategy, note?: string | null, id?: number): number {
  const err = validateStrategy(s);
  if (err) throw new Error(err);
  const db = getDb();
  const json = JSON.stringify({ ...s, name });
  if (id) {
    db.prepare(
      `UPDATE strategies SET name = ?, strategy = ?, note = ?, updated_at = datetime('now','localtime') WHERE id = ?`,
    ).run(name, json, note ?? null, id);
    return id;
  }
  return Number(db.prepare(`INSERT INTO strategies (name, strategy, note) VALUES (?, ?, ?)`).run(name, json, note ?? null).lastInsertRowid);
}

export function deleteStrategy(id: number) {
  getDb().prepare(`DELETE FROM strategies WHERE id = ?`).run(id);
}
