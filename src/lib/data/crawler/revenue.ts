/**
 * 月營收爬蟲
 * 主要來源：公開資訊觀測站 每月營業收入彙總表（靜態頁，Big5）
 *   https://mopsov.twse.com.tw/nas/t21/{sii|otc}/t21sc03_{民國年}_{月}_{0國內|1國外}.html
 * 備援（只有最新一個月）：TWSE / TPEx OpenAPI
 */
import * as cheerio from "cheerio";
import { clean, CrawlError, fetchJson, fetchText, parseNum } from "@/lib/data/crawler/http";
import type { Market, RevenueRow } from "@/lib/data/crawler/store";

const MOPS_HOSTS = ["https://mopsov.twse.com.tw", "https://mops.twse.com.tw"];

export function revenueUrls(market: Market, year: number, month: number, foreign: 0 | 1): string[] {
  const roc = year - 1911;
  // 民國 101 年(含)以前的頁面沒有 _0/_1 後綴
  const file = roc <= 101 ? `t21sc03_${roc}_${month}.html` : `t21sc03_${roc}_${month}_${foreign}.html`;
  return MOPS_HOSTS.map((h) => `${h}/nas/t21/${market}/${file}`);
}

/** 解析 t21sc03 HTML（已解碼為字串） */
export function parseRevenueHtml(html: string, year: number, month: number): RevenueRow[] {
  const $ = cheerio.load(html);
  const rows: RevenueRow[] = [];
  const seen = new Set<string>();
  let industry: string | null = null;

  $("tr").each((_, tr) => {
    const $tr = $(tr);
    const cells = $tr.children("td, th");
    const own = clean($tr.text());

    // 產業別標題列，例如「產業別：半導體業」
    if (own.length < 40) {
      const m = own.match(/產業別[:：](.+)/);
      if (m) {
        industry = m[1].replace(/單位[:：].*$/, "") || null;
        return;
      }
    }

    const tds = $tr.children("td");
    if (tds.length < 10 || cells.length !== tds.length) return;
    const code = clean(tds.eq(0).text());
    if (!/^\d{4,6}[A-Z]?$/.test(code) || seen.has(code)) return;
    seen.add(code);

    const v = (i: number) => parseNum(tds.eq(i).text());
    const noteRaw = tds.length > 10 ? clean(tds.eq(10).text()) : "";
    rows.push({
      code,
      name: clean(tds.eq(1).text()),
      industry,
      year,
      month,
      revenue: v(2),
      last_month_revenue: v(3),
      last_year_revenue: v(4),
      mom: v(5),
      yoy: v(6),
      cum_revenue: v(7),
      last_year_cum_revenue: v(8),
      cum_yoy: v(9),
      note: noteRaw && noteRaw !== "-" ? noteRaw : null,
    });
  });
  return rows;
}

async function fetchFirst(urls: string[]): Promise<string | null> {
  let lastErr: unknown = null;
  for (const url of urls) {
    try {
      return await fetchText(url);
    } catch (err) {
      lastErr = err;
      if (err instanceof CrawlError && err.status === 404) continue;
    }
  }
  if (lastErr instanceof CrawlError && lastErr.status === 404) return null;
  throw lastErr;
}

/** 爬某市場某月份（國內 + 國外 KY 公司） */
export async function crawlRevenueMonth(
  market: Market,
  year: number,
  month: number,
  delay: () => Promise<void>,
): Promise<RevenueRow[]> {
  const all: RevenueRow[] = [];
  const parts: (0 | 1)[] = year - 1911 <= 101 ? [0] : [0, 1];
  for (const part of parts) {
    const html = await fetchFirst(revenueUrls(market, year, month, part));
    await delay();
    if (!html) continue;
    all.push(...parseRevenueHtml(html, year, month));
  }
  return all;
}

// ---------- OpenAPI 備援（最新月份） ----------

const OPENAPI_REVENUE: Record<Market, string> = {
  sii: "https://openapi.twse.com.tw/v1/opendata/t187ap05_L",
  otc: "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap05_O",
};

/** 用「欄位名稱包含」的方式找值，因為 TWSE 和 TPEx 欄位名稱略有差異 */
export function pick(obj: Record<string, unknown>, ...keys: string[]): unknown {
  for (const k of keys) {
    if (k in obj) return obj[k];
  }
  const entries = Object.entries(obj);
  for (const k of keys) {
    const hit = entries.find(([key]) => clean(key).includes(clean(k)));
    if (hit) return hit[1];
  }
  return undefined;
}

export async function crawlRevenueOpenApi(market: Market): Promise<RevenueRow[]> {
  const data = await fetchJson<Record<string, unknown>[]>(OPENAPI_REVENUE[market]);
  const rows: RevenueRow[] = [];
  for (const o of data) {
    const ym = String(pick(o, "資料年月") ?? "").replace(/\D/g, "");
    if (ym.length < 4) continue;
    const roc = Number(ym.slice(0, -2));
    const month = Number(ym.slice(-2));
    const code = clean(String(pick(o, "公司代號") ?? ""));
    if (!code) continue;
    const note = clean(String(pick(o, "備註") ?? ""));
    rows.push({
      code,
      name: clean(String(pick(o, "公司名稱") ?? code)),
      industry: (pick(o, "產業別") as string) ?? null,
      year: roc + 1911,
      month,
      revenue: parseNum(pick(o, "營業收入-當月營收", "當月營收")),
      last_month_revenue: parseNum(pick(o, "營業收入-上月營收", "上月營收")),
      last_year_revenue: parseNum(pick(o, "營業收入-去年當月營收", "去年當月營收")),
      mom: parseNum(pick(o, "營業收入-上月比較增減(%)", "上月比較增減")),
      yoy: parseNum(pick(o, "營業收入-去年同月增減(%)", "去年同月增減")),
      cum_revenue: parseNum(pick(o, "累計營業收入-當月累計營收", "當月累計營收")),
      last_year_cum_revenue: parseNum(pick(o, "累計營業收入-去年累計營收", "去年累計營收")),
      cum_yoy: parseNum(pick(o, "累計營業收入-前期比較增減(%)", "前期比較增減")),
      note: note && note !== "-" ? note : null,
    });
  }
  return rows;
}
