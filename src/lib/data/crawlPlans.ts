/** 把「要更新什麼」拆成一步一步的工作 */
import { crawlDailyRange, crawlFinancialsRange, crawlRevenueRange, fmtYM, fmtYQ, latestQuarter, latestRevenueMonth, monthRange, parseYM, parseYQ, quarterRange, updateLatest, updateQuotes } from "@/lib/data/crawler";
import { weekdays } from "@/lib/data/crawler/daily";
import { crawlStatementQuarter } from "@/lib/data/crawler/statements";
import { crawlDividends } from "@/lib/data/crawler/dividends";
import type { Step } from "@/lib/data/jobs";

export const KINDS = ["quotes", "revenue", "financials", "statements", "dividends"] as const;
export type CrawlKind = (typeof KINDS)[number];
export const KIND_LABEL: Record<CrawlKind, string> = { quotes: "股價與三大法人", revenue: "月營收", financials: "季報", statements: "現金流與資產負債", dividends: "除權息" };

/** 更新最新一期 */
export function latestSteps(kinds: CrawlKind[]): Step[] {
  const y = new Date().getFullYear();
  const run: Record<CrawlKind, Step["run"]> = {
    quotes: (log) => updateQuotes(log),
    revenue: (log) => updateLatest("revenue", log),
    financials: (log) => updateLatest("financials", log),
    statements: (log) => {
      const q = latestQuarter();
      return crawlStatementQuarter(q.year, q.quarter, { force: true, log });
    },
    dividends: (log) => crawlDividends([y - 1, y], log),
  };
  return kinds.map((k) => ({ label: `最新${KIND_LABEL[k]}`, run: run[k] }));
}

const isoToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** 補抓一段期間；抓過的會略過，force 才重抓。由新到舊，中途取消也先有最近的資料 */
export function backfillSteps(kind: CrawlKind, from: string, to: string, force: boolean): Step[] {
  const check = (ok: boolean, msg: string) => {
    if (!ok) throw new Error(msg);
  };
  if (kind === "revenue") {
    const a = parseYM(from);
    const b = parseYM(to);
    check(a.month >= 1 && a.month <= 12 && b.month >= 1 && b.month <= 12, "月份要在 1～12 之間");
    const last = latestRevenueMonth();
    const end = b.year * 12 + b.month > last.year * 12 + last.month ? last : b;
    const list = monthRange(a, end);
    check(a.year >= 2013, "月營收最早支援到 2013-01");
    check(list.length > 0, "開始月份要早於結束月份，而且資料要已經公布");
    return list.reverse().map((m) => ({ label: `月營收 ${fmtYM(m)}`, run: (log) => crawlRevenueRange([m], { force, log }) }));
  }
  if (kind === "financials" || kind === "statements") {
    const a = parseYQ(from);
    const b = parseYQ(to);
    const last = latestQuarter();
    const end = b.year * 4 + b.quarter > last.year * 4 + last.quarter ? last : b;
    const list = quarterRange(a, end);
    check(a.year >= 2013, "季報最早支援到 2013Q1");
    check(list.length > 0, "開始季度要早於結束季度，而且資料要已經公布");
    return list.reverse().map((q) => ({
      label: `${KIND_LABEL[kind]} ${fmtYQ(q)}`,
      run: (log) => (kind === "financials" ? crawlFinancialsRange([q], { force, log }) : crawlStatementQuarter(q.year, q.quarter, { force, log })),
    }));
  }
  if (kind === "quotes") {
    const ok = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(new Date(`${s}T00:00:00`).getTime());
    check(ok(from) && ok(to), "日期格式錯誤（請用 2026-01-31）");
    const list = weekdays(from, to > isoToday() ? isoToday() : to);
    check(from >= "2013-01-01", "股價最早支援到 2013-01-01");
    check(list.length > 0, "這段期間沒有平日");
    check(list.length <= 800, "一次最多補 800 個平日（約 3 年），請分段補抓");
    return list.reverse().map((d) => ({ label: `股價與法人 ${d}`, run: (log) => crawlDailyRange([d], { force, log }) }));
  }
  const a = Number(from);
  const b = Math.min(Number(to), new Date().getFullYear());
  check(Number.isInteger(a) && Number.isInteger(b) && a >= 2013 && a <= b, "年份錯誤（最早 2013，開始要早於結束）");
  return Array.from({ length: b - a + 1 }, (_, i) => b - i).map((y) => ({ label: `除權息 ${y}`, run: (log) => crawlDividends([y], log) }));
}
