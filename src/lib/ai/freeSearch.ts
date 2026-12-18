/**
 * 免費的網路搜尋：Gemini 內建 Google 搜尋不能用時的替代方案（免費方案的 Gemini 3 系列沒有搜尋額度）
 *
 *   1. 用 Google 新聞 RSS 搜尋關鍵字（和個股新聞同一個來源），拿到標題、來源、日期、摘要
 *   2. 前幾則試著讀全文（readUrl 的安全限制照舊）；讀不到就只用標題和摘要
 * 結果只當資料交給模型整理，不執行網頁內容。
 */
import * as cheerio from "cheerio";
import { fetchText } from "@/lib/data/crawler/http";
import { readUrl } from "./webFetch";

export interface SearchItem {
  title: string;
  source: string | null;
  date: string | null; // YYYY-MM-DD
  link: string;
  snippet: string;
  text?: string; // 讀到的全文（前段）
}

export interface SearchResult {
  query: string;
  items: SearchItem[];
}

function parse(xml: string): SearchItem[] {
  const $ = cheerio.load(xml, { xmlMode: true });
  const out: SearchItem[] = [];
  $("item").each((_, el) => {
    const $el = $(el);
    const source = $el.find("source").first().text().trim() || null;
    let title = $el.find("title").first().text().trim();
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3));
    const link = $el.find("link").first().text().trim();
    const pub = new Date($el.find("pubDate").first().text().trim());
    // description 是一小段 HTML，取純文字
    const snippet = cheerio.load($el.find("description").first().text()).text().replace(/\s+/g, " ").trim();
    if (title && link)
      out.push({ title, source, link, snippet: snippet === title ? "" : snippet.slice(0, 300), date: Number.isNaN(pub.getTime()) ? null : pub.toISOString().slice(0, 10) });
  });
  return out;
}

/** read：前幾則要讀全文（每則最多約 3,000 字） */
export async function searchWeb(query: string, opts: { limit?: number; read?: number; days?: number } = {}): Promise<SearchResult> {
  const { limit = 10, read = 0, days = 90 } = opts;
  const q = encodeURIComponent(`${query} when:${days}d`);
  const xml = await fetchText(`${process.env.NEWS_RSS_BASE ?? "https://news.google.com"}/rss/search?q=${q}&hl=zh-TW&gl=TW&ceid=TW:zh-Hant`, { encoding: "utf-8", retries: 2 });
  const items = parse(xml)
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))
    .slice(0, limit);
  // Google 新聞的連結是轉址頁，常常讀不到原文；讀到的才用
  await Promise.all(
    items.slice(0, read).map(async (it) => {
      try {
        const p = await readUrl(it.link);
        if (!/news\.google\.com/.test(p.url) && p.text.length > 200) {
          it.text = p.text.slice(0, 3000);
          it.link = p.url;
        }
      } catch {
        /* 讀不到就只用標題與摘要 */
      }
    }),
  );
  return { query, items };
}

/** 整理成給模型看的文字 */
export function resultsForPrompt(r: SearchResult): string {
  if (!r.items.length) return "（沒有找到相關資料）";
  return r.items
    .map((x, i) => `[${i + 1}] ${x.date ?? "日期不明"}｜${x.source ?? "來源不明"}｜${x.title}${x.snippet ? `\n${x.snippet}` : ""}${x.text ? `\n全文節錄：${x.text}` : ""}`)
    .join("\n\n");
}
