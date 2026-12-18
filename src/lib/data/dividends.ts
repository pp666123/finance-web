/**
 * 個股股利：配股配息紀錄、填息天數、殖利率、配息頻率
 *
 * 填息：除權息之後，收盤價回到「除權息前收盤價」的那一天就算填息（填權也一樣）。
 *   填息天數 = 從除權息當天起算的第幾個交易日（當天就漲回去 = 1 天）。
 *   收盤價資料從資料庫最早的那天開始，更早的除權息沒辦法算填息。
 */
import { getDb } from "./db";

export interface DividendEvent {
  ex_date: string;
  kind: "息" | "權" | "權息";
  status: "done" | "upcoming";
  cash: number | null; // 元／股
  stock_per_k: number | null; // 每千股配股（股）
  value: number | null; // 權值＋息值
  pre_close: number | null;
  ref_price: number | null;
  detail_ok: number;
  /** 殖利率：現金股利 ÷ 除息前收盤 */
  yield: number | null;
  fill:
    | { state: "filled"; date: string; days: number }
    | { state: "open"; days: number; close: number; gap: number } // 還沒填息：已經過幾天、現在離目標差多少 %
    | { state: "unknown" }; // 沒有那段期間的股價
}

export interface DividendYear {
  year: number;
  cash: number;
  stockPerK: number;
  count: number;
}

export interface DividendInfo {
  events: DividendEvent[]; // 新到舊，不含現金增資
  upcoming: DividendEvent | null;
  years: DividendYear[];
  last12: { cash: number; count: number; yield: number | null; close: number | null; frequency: string | null };
  fillStats: { filled: number; total: number; avgDays: number | null; medianDays: number | null; within30: number };
  needDetail: boolean; // 上市的權／權息還沒查詳細資料
  priceFrom: string | null;
}

const FREQ: Record<number, string> = { 1: "年配", 2: "半年配", 3: "一年三次", 4: "季配", 12: "月配" };

export function getDividends(code: string, today = new Date().toISOString().slice(0, 10)): DividendInfo {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT ex_date, kind, status, cash, stock_per_k, value, pre_close, ref_price, detail_ok FROM dividends
       WHERE code = ? AND kind <> '增資' ORDER BY ex_date DESC`,
    )
    .all(code) as Omit<DividendEvent, "yield" | "fill">[];
  const px = db.prepare(`SELECT date, close FROM daily_quote WHERE code = ? AND close IS NOT NULL ORDER BY date`).all(code) as {
    date: string;
    close: number;
  }[];
  const priceFrom = px[0]?.date ?? null;
  const idxOf = (d: string) => {
    // 第一個 >= d 的交易日
    let lo = 0;
    let hi = px.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (px[m].date < d) lo = m + 1;
      else hi = m;
    }
    return lo;
  };

  const events: DividendEvent[] = [];
  let upcoming: DividendEvent | null = null;
  for (const r of rows) {
    if (r.status === "upcoming") {
      if (r.ex_date >= today && (!upcoming || r.ex_date < upcoming.ex_date)) upcoming = { ...r, yield: null, fill: { state: "unknown" } };
      continue;
    }
    let fill: DividendEvent["fill"] = { state: "unknown" };
    const i0 = idxOf(r.ex_date);
    if (r.pre_close != null && priceFrom && r.ex_date >= priceFrom && i0 < px.length && px[i0].date === r.ex_date) {
      let j = i0;
      while (j < px.length && px[j].close < r.pre_close) j++;
      fill =
        j < px.length
          ? { state: "filled", date: px[j].date, days: j - i0 + 1 }
          : { state: "open", days: px.length - i0, close: px[px.length - 1].close, gap: (px[px.length - 1].close / r.pre_close - 1) * 100 };
    }
    events.push({ ...r, yield: r.cash != null && r.pre_close ? (r.cash / r.pre_close) * 100 : null, fill });
  }

  const byYear = new Map<number, DividendYear>();
  for (const e of events) {
    const y = Number(e.ex_date.slice(0, 4));
    const v = byYear.get(y) ?? { year: y, cash: 0, stockPerK: 0, count: 0 };
    v.cash += e.cash ?? 0;
    v.stockPerK += e.stock_per_k ?? 0;
    v.count++;
    byYear.set(y, v);
  }

  const yearAgo = new Date(new Date(today).getTime() - 365 * 86400_000).toISOString().slice(0, 10);
  const recent = events.filter((e) => e.ex_date > yearAgo && (e.cash ?? 0) > 0);
  const cash12 = recent.reduce((s, e) => s + (e.cash ?? 0), 0);
  const close = px.at(-1)?.close ?? null;

  const done = events.filter((e) => e.fill.state !== "unknown");
  const filledDays = events.flatMap((e) => (e.fill.state === "filled" ? [e.fill.days] : [])).sort((a, b) => a - b);
  const median = filledDays.length
    ? filledDays.length % 2
      ? filledDays[(filledDays.length - 1) / 2]
      : (filledDays[filledDays.length / 2 - 1] + filledDays[filledDays.length / 2]) / 2
    : null;

  return {
    events,
    upcoming,
    years: [...byYear.values()].sort((a, b) => b.year - a.year),
    last12: {
      cash: cash12,
      count: recent.length,
      yield: close && cash12 > 0 ? (cash12 / close) * 100 : null,
      close,
      frequency: recent.length ? (FREQ[recent.length] ?? `一年 ${recent.length} 次`) : null,
    },
    fillStats: {
      filled: filledDays.length,
      total: done.length,
      avgDays: filledDays.length ? filledDays.reduce((s, x) => s + x, 0) / filledDays.length : null,
      medianDays: median,
      within30: filledDays.filter((d) => d <= 30).length,
    },
    needDetail: rows.some((r) => r.detail_ok === 0 && r.status === "done"),
    priceFrom,
  };
}
