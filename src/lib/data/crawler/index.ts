import { MOPS_DELAY_MS, sleep } from "@/lib/data/crawler/http";
import { crawlFinancialsOpenApi, crawlFinancialsQuarter } from "@/lib/data/crawler/financials";
import { crawlInstDay, crawlPricesDay, weekdays } from "@/lib/data/crawler/daily";
import { getDb } from "@/lib/data/db";
import { crawlQuotes } from "@/lib/data/crawler/quotes";
import { crawlRevenueMonth, crawlRevenueOpenApi } from "@/lib/data/crawler/revenue";
import {
  alreadyCrawled,
  logCrawl,
  MARKET_LABEL,
  MARKETS,
  type Market,
  saveFinancials,
  saveInstitutional,
  saveQuotes,
  saveRevenue,
} from "@/lib/data/crawler/store";

export type Log = (msg: string) => void;

export interface YM {
  year: number;
  month: number;
}
export interface YQ {
  year: number;
  quarter: number;
}

export const fmtYM = ({ year, month }: YM) => `${year}-${String(month).padStart(2, "0")}`;
export const fmtYQ = ({ year, quarter }: YQ) => `${year}Q${quarter}`;

export function parseYM(s: string): YM {
  const m = s.match(/^(\d{4})-?(\d{1,2})$/);
  if (!m) throw new Error(`月份格式錯誤：${s}（請用 2025-01）`);
  return { year: Number(m[1]), month: Number(m[2]) };
}
export function parseYQ(s: string): YQ {
  const m = s.match(/^(\d{4})[Qq-]?([1-4])$/);
  if (!m) throw new Error(`季度格式錯誤：${s}（請用 2025Q1）`);
  return { year: Number(m[1]), quarter: Number(m[2]) };
}

export function monthRange(from: YM, to: YM): YM[] {
  const out: YM[] = [];
  let { year, month } = from;
  while (year < to.year || (year === to.year && month <= to.month)) {
    out.push({ year, month });
    month++;
    if (month > 12) {
      month = 1;
      year++;
    }
  }
  return out;
}

export function quarterRange(from: YQ, to: YQ): YQ[] {
  const out: YQ[] = [];
  let { year, quarter } = from;
  while (year < to.year || (year === to.year && quarter <= to.quarter)) {
    out.push({ year, quarter });
    quarter++;
    if (quarter > 4) {
      quarter = 1;
      year++;
    }
  }
  return out;
}

/** 最近一個「應已公布」的月營收月份：每月 10 日前公布上月營收 */
export function latestRevenueMonth(now = new Date()): YM {
  const d = new Date(now.getFullYear(), now.getMonth() - (now.getDate() > 10 ? 1 : 2), 1);
  return { year: d.getFullYear(), month: d.getMonth() + 1 };
}

/** 最近一個「法定期限已過」的季報：Q1 5/15、Q2 8/14、Q3 11/14、Q4 隔年 3/31 */
export function latestQuarter(now = new Date()): YQ {
  const y = now.getFullYear();
  const md = (now.getMonth() + 1) * 100 + now.getDate();
  if (md >= 1115) return { year: y, quarter: 3 };
  if (md >= 815) return { year: y, quarter: 2 };
  if (md >= 516) return { year: y, quarter: 1 };
  if (md >= 401) return { year: y - 1, quarter: 4 };
  return { year: y - 1, quarter: 3 };
}

const delay = () => sleep(MOPS_DELAY_MS);

interface RangeOpts {
  markets?: Market[];
  force?: boolean;
  log?: Log;
}

export async function crawlRevenueRange(months: YM[], opts: RangeOpts = {}) {
  const { markets = MARKETS, force = false, log = console.log } = opts;
  let total = 0;
  for (const ym of months) {
    for (const market of markets) {
      const period = fmtYM(ym);
      const tag = `[月營收 ${period} ${MARKET_LABEL[market]}]`;
      if (!force && alreadyCrawled("revenue", market, period)) {
        log(`${tag} 已有資料，略過（加 --force 重抓）`);
        continue;
      }
      try {
        const rows = await crawlRevenueMonth(market, ym.year, ym.month, delay);
        const n = saveRevenue(rows, market, "mops");
        logCrawl("revenue", market, period, n ? "ok" : "empty", n);
        log(`${tag} ${n ? `寫入 ${n} 筆` : "沒有資料（可能尚未公布）"}`);
        total += n;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logCrawl("revenue", market, period, "error", 0, msg);
        log(`${tag} 失敗：${msg}`);
      }
    }
  }
  return total;
}

export async function crawlFinancialsRange(quarters: YQ[], opts: RangeOpts = {}) {
  const { markets = MARKETS, force = false, log = console.log } = opts;
  let total = 0;
  for (const yq of quarters) {
    for (const market of markets) {
      const period = fmtYQ(yq);
      const tag = `[季報 ${period} ${MARKET_LABEL[market]}]`;
      if (!force && alreadyCrawled("financials", market, period)) {
        log(`${tag} 已有資料，略過（加 --force 重抓）`);
        continue;
      }
      try {
        const rows = await crawlFinancialsQuarter(market, yq.year, yq.quarter);
        const n = saveFinancials(rows, market, "mops");
        logCrawl("financials", market, period, n ? "ok" : "empty", n);
        log(`${tag} ${n ? `寫入 ${n} 筆` : "沒有資料（可能尚未公布）"}`);
        total += n;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logCrawl("financials", market, period, "error", 0, msg);
        log(`${tag} 失敗：${msg}`);
      }
      await delay();
    }
  }
  return total;
}

/** 網頁按鈕一次最多補幾天（每天要發 4 次請求、每次間隔 3 秒，約 12 秒一天） */
export const QUOTE_GAP_LIMIT = 30;

const dayAfter = (d: string) => {
  const t = new Date(`${d}T00:00:00`);
  t.setDate(t.getDate() + 1);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
};

/** 上次有收盤價的隔天 ～ 最新交易日的前一天，之間的平日；超過 limit 天只留最近的 limit 天 */
export function quoteGap(lastBefore: string | null, latest: string | null, limit = QUOTE_GAP_LIMIT) {
  if (!lastBefore || !latest || lastBefore >= latest) return { all: [] as string[], todo: [] as string[] };
  const all = weekdays(dayAfter(lastBefore), latest).filter((d) => d < latest);
  return { all, todo: all.slice(-limit) };
}

/**
 * 更新收盤價：
 *   1. 用 OpenAPI 抓最新一個交易日（快，一個市場一次請求）
 *   2. 從上次有收盤價的隔天，到最新交易日的前一天，逐日補抓缺的收盤價和三大法人
 *      （電腦幾天沒開、排程沒跑也能一次補齊；最多補 QUOTE_GAP_LIMIT 天，更久的請用 npm run crawl -- daily）
 *   3. 補抓最新交易日的三大法人
 */
export async function updateQuotes(log: Log = console.log) {
  let total = 0;
  const dates = new Set<string>();
  // 更新前，資料庫裡最後一個有收盤價的交易日（用 0050 判斷，避免個別股票停牌干擾）
  const lastBefore = (
    getDb().prepare(`SELECT MAX(date) d FROM daily_quote WHERE code = '0050' AND close IS NOT NULL`).get() as { d: string | null }
  ).d;
  for (const market of MARKETS) {
    try {
      const rows = await crawlQuotes(market);
      const n = saveQuotes(rows, market);
      const date = rows[0]?.date ?? "latest";
      if (rows[0]) dates.add(rows[0].date);
      logCrawl("quotes", market, date, n ? "ok" : "empty", n, "openapi");
      log(`[股價 ${MARKET_LABEL[market]}] ${date} 寫入 ${n} 筆`);
      total += n;
    } catch (err) {
      log(`[股價 ${MARKET_LABEL[market]}] 失敗：${err instanceof Error ? err.message : err}`);
    }
  }
  // 補中間缺的日子
  const latest = [...dates].sort().at(-1);
  const { all, todo: gap } = quoteGap(lastBefore, latest ?? null);
  if (all.length) {
    if (all.length > gap.length) {
        log(
          `缺了 ${all.length} 個平日（${all[0]} ～ ${all.at(-1)}），網頁一次最多補最近 ${QUOTE_GAP_LIMIT} 天；更早的請在終端機執行：npm run crawl -- daily ${all[0]} ${all[all.length - gap.length - 1]}`,
        );
      }
    log(`補抓 ${lastBefore} 之後缺的 ${gap.length} 個平日（${gap[0]} ～ ${gap.at(-1)}），假日會顯示沒有資料，約需 ${Math.ceil((gap.length * 12) / 60)} 分鐘…`);
    total += await crawlDailyRange(gap, { kinds: ["prices", "insti"], force: false, log });
  } else if (lastBefore && latest) {
    log(`資料庫已經有到 ${lastBefore}，沒有缺的日子`);
  }
  for (const date of dates) {
    total += await crawlDailyRange([date], { kinds: ["insti"], force: true, log });
  }
  return total;
}

const DAILY_DELAY_MS = Number(process.env.DAILY_DELAY_MS ?? 3000);

/**
 * 歷史每日資料：收盤行情（prices）與三大法人（insti）
 * 證交所有頻率限制（約每 5 秒 3 次），所以每次請求間隔 DAILY_DELAY_MS。
 */
export async function crawlDailyRange(
  dates: string[],
  opts: RangeOpts & { kinds?: ("prices" | "insti")[] } = {},
) {
  const { markets = MARKETS, force = false, log = console.log, kinds = ["prices", "insti"] } = opts;
  let total = 0;
  let done = 0;
  const t0 = Date.now();
  for (const date of dates) {
    done++;
    // 每 20 天報一次進度與預估剩餘時間
    if (done > 1 && done % 20 === 1) {
      const per = (Date.now() - t0) / (done - 1);
      log(`── 進度 ${done - 1}/${dates.length} 天，預估還要 ${Math.ceil((per * (dates.length - done + 1)) / 60000)} 分鐘`);
    }
    for (const market of markets) {
      for (const kind of kinds) {
        const label = kind === "prices" ? "收盤價" : "法人";
        const tag = `[${label} ${date} ${MARKET_LABEL[market]}] (${done}/${dates.length})`;
        if (!force && alreadyCrawled(kind, market, date)) continue;
        try {
          let n: number;
          if (kind === "prices") {
            n = saveQuotes(await crawlPricesDay(market, date), market);
          } else {
            n = saveInstitutional(await crawlInstDay(market, date));
          }
          logCrawl(kind, market, date, n ? "ok" : "empty", n);
          log(`${tag} ${n ? `寫入 ${n} 筆` : "沒有資料（假日或尚未收盤）"}`);
          total += n;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          // 寫紀錄本身失敗（例如資料庫被網站鎖住）也不能讓整個爬蟲停掉
          try {
            logCrawl(kind, market, date, "error", 0, msg);
          } catch (logErr) {
            log(`${tag} 無法寫入紀錄：${logErr instanceof Error ? logErr.message : logErr}`);
          }
          log(`${tag} 失敗：${msg}（略過，重跑同一個指令會補抓）`);
        }
        await sleep(DAILY_DELAY_MS);
      }
    }
  }
  return total;
}

/**
 * 更新最新資料：先用 OpenAPI（快、穩定），再用 MOPS 補最近一期（含 OpenAPI 沒有的金融業等）。
 */
export async function updateLatest(kind: "revenue" | "financials", log: Log = console.log) {
  let total = 0;
  for (const market of MARKETS) {
    const label = kind === "revenue" ? "月營收" : "季報";
    try {
      let n: number;
      let period = "latest";
      if (kind === "revenue") {
        const rows = await crawlRevenueOpenApi(market);
        n = saveRevenue(rows, market, "openapi");
        if (rows[0]) period = fmtYM(rows[0]);
      } else {
        const rows = await crawlFinancialsOpenApi(market);
        n = saveFinancials(rows, market, "openapi");
        if (rows[0]) period = fmtYQ(rows[0]);
      }
      logCrawl(kind, market, period, n ? "ok" : "empty", n, "openapi");
      log(`[${label} OpenAPI ${MARKET_LABEL[market]}] ${period} 寫入 ${n} 筆`);
      total += n;
    } catch (err) {
      log(`[${label} OpenAPI ${MARKET_LABEL[market]}] 失敗：${err instanceof Error ? err.message : err}`);
    }
  }
  if (kind === "revenue") {
    total += await crawlRevenueRange([latestRevenueMonth()], { force: true, log });
  } else {
    total += await crawlFinancialsRange([latestQuarter()], { force: true, log });
  }
  return total;
}
