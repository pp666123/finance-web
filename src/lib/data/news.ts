/**
 * 個股新聞：Google 新聞 RSS 搜尋「代號 公司名」
 *   https://news.google.com/rss/search?q=...&hl=zh-TW&gl=TW&ceid=TW:zh-Hant
 */
import * as cheerio from "cheerio";
import { fetchText } from "@/lib/data/crawler/http";
import { getDb } from "@/lib/data/db";

export interface NewsItem {
  link: string;
  title: string;
  source: string | null;
  published_at: string | null;
}

export function parseNewsRss(xml: string): NewsItem[] {
  const $ = cheerio.load(xml, { xmlMode: true });
  const items: NewsItem[] = [];
  $("item").each((_, el) => {
    const $el = $(el);
    const link = $el.find("link").first().text().trim();
    let title = $el.find("title").first().text().trim();
    const source = $el.find("source").first().text().trim() || null;
    // Google 新聞標題結尾會帶「 - 來源」，拿掉
    if (source && title.endsWith(` - ${source}`)) title = title.slice(0, -(source.length + 3));
    const pub = $el.find("pubDate").first().text().trim();
    const d = pub ? new Date(pub) : null;
    if (link && title) {
      items.push({
        link,
        title,
        source,
        published_at: d && !Number.isNaN(d.getTime()) ? d.toISOString() : null,
      });
    }
  });
  return items;
}

function logNews(code: string, status: "ok" | "empty" | "error", rows: number, message?: string) {
  getDb()
    .prepare(`INSERT INTO crawl_log (kind, market, period, status, rows, message) VALUES ('news', 'all', ?, ?, ?, ?)`)
    .run(code, status, rows, message ?? null);
}

export async function crawlNews(code: string, name: string): Promise<number> {
  const q = encodeURIComponent(`${code} ${name} when:30d`);
  let xml: string;
  try {
    xml = await fetchText(`https://news.google.com/rss/search?q=${q}&hl=zh-TW&gl=TW&ceid=TW:zh-Hant`, {
      encoding: "utf-8",
    });
  } catch (err) {
    logNews(code, "error", 0, err instanceof Error ? err.message : String(err));
    throw err;
  }
  const items = parseNewsRss(xml);
  logNews(code, items.length ? "ok" : "empty", items.length);
  const db = getDb();
  const stmt = db.prepare(
    `INSERT INTO news (code, link, title, source, published_at) VALUES (@code, @link, @title, @source, @published_at)
     ON CONFLICT(code, link) DO UPDATE SET title = excluded.title, source = excluded.source,
       published_at = excluded.published_at, fetched_at = datetime('now','localtime')`,
  );
  db.transaction(() => {
    for (const it of items) stmt.run({ code, ...it });
  })();
  return items.length;
}

export function getNews(code: string, limit = 60): NewsItem[] {
  return getDb()
    .prepare(
      `SELECT link, title, source, published_at FROM news WHERE code = ?
       ORDER BY published_at DESC LIMIT ?`,
    )
    .all(code, limit) as NewsItem[];
}

/** 上次抓新聞距今幾分鐘；沒抓過回傳 null */
export function newsAgeMinutes(code: string): number | null {
  const row = getDb()
    .prepare(
      `SELECT (julianday('now','localtime') - julianday(MAX(fetched_at))) * 1440 AS m FROM news WHERE code = ?`,
    )
    .get(code) as { m: number | null };
  return row.m;
}
