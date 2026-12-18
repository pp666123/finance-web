/**
 * AI 助理的 read_url 工具：讀取一個公開網頁，取出標題與內文純文字。
 *
 * 安全限制（網址可能來自使用者或搜尋結果）：
 *   - 只允許 http / https，而且只連公開網路：localhost、內網（10.x、192.168.x…）一律拒絕，
 *     每次轉址都重新檢查，避免被導到本機服務。
 *   - 最多 15 秒、2 MB、轉址 5 次；只讀文字類內容（HTML、純文字、JSON、XML）。
 *   - 不送 cookie、不執行網頁的 JavaScript，回傳的文字只當資料給模型看。
 */
import * as cheerio from "cheerio";
import iconv from "iconv-lite";
import dns from "node:dns/promises";
import net from "node:net";

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_CHARS = 8000;
const MAX_REDIRECTS = 5;

export interface PageText {
  url: string; // 實際讀到的網址（轉址後）
  title: string;
  text: string;
  truncated: boolean;
}

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  if (v6 === "::" || v6 === "::1") return true;
  const mapped = v6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIp(mapped[1]);
  return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(v6);
}

async function assertPublic(u: URL, allowPrivate: boolean) {
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("只能讀取 http / https 網址");
  if (u.username || u.password) throw new Error("網址不能包含帳號密碼");
  if (allowPrivate) return;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal"))
    throw new Error("不能讀取本機或內網網址");
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true, verbatim: true });
  if (!addrs.length) throw new Error(`找不到主機 ${host}`);
  if (addrs.some((a) => isPrivateIp(a.address))) throw new Error("不能讀取本機或內網網址");
}

function decode(buf: Buffer, contentType: string): string {
  let charset = contentType.match(/charset=([\w-]+)/i)?.[1];
  if (!charset) {
    const head = buf.subarray(0, 4096).toString("latin1");
    charset = head.match(/<meta[^>]+charset=["']?([\w-]+)/i)?.[1];
  }
  const cs = (charset ?? "utf-8").toLowerCase();
  // 台灣網站常見 big5；iconv 不認得的編碼就當 UTF-8
  return iconv.encodingExists(cs) ? iconv.decode(buf, cs) : buf.toString("utf8");
}

function htmlToText(html: string): { title: string; text: string } {
  const $ = cheerio.load(html);
  const title = ($("meta[property='og:title']").attr("content") || $("title").first().text() || "").trim();
  $("script, style, noscript, svg, iframe, form, nav, header, footer, aside, [role=navigation], [aria-hidden=true]").remove();
  const root = $("article").first().length ? $("article").first() : $("main").first().length ? $("main").first() : $("body");
  // 區塊元素之間補換行，避免整篇黏成一行
  root.find("p, div, li, h1, h2, h3, h4, h5, h6, tr, br, section").each((_, el) => {
    $(el).append("\n");
  });
  const text = root
    .text()
    .replace(/[ \t 　]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, text };
}

/** allowPrivate 只給測試用，AI 工具一律是 false */
export async function readUrl(raw: string, opts: { allowPrivate?: boolean } = {}): Promise<PageText> {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new Error(`網址格式不正確：${raw}`);
  }
  let res: Response | null = null;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    await assertPublic(u, !!opts.allowPrivate);
    res = await fetch(u, {
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
        "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.6",
      },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      u = new URL(res.headers.get("location")!, u);
      continue;
    }
    break;
  }
  if (!res) throw new Error("讀取失敗");
  if (res.status >= 300 && res.status < 400) throw new Error("轉址次數太多");
  if (!res.ok) throw new Error(`網站回應 ${res.status}`);

  const type = (res.headers.get("content-type") ?? "").toLowerCase();
  if (type.includes("pdf")) throw new Error("這是 PDF 檔，目前只能讀網頁文字");
  if (type && !/text\/|html|json|xml/.test(type)) throw new Error(`不支援的內容類型：${type}`);

  // 讀到 2 MB 為止
  const reader = res.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
      if (size > MAX_BYTES) {
        await reader.cancel();
        break;
      }
    }
  }
  const body = decode(Buffer.concat(chunks), type);
  const { title, text } = /html|xml/.test(type) || /<html|<body/i.test(body.slice(0, 2000)) ? htmlToText(body) : { title: "", text: body.trim() };
  if (!text) throw new Error("這個網頁沒有可讀的文字（可能需要登入或用 JavaScript 產生內容）");
  return { url: u.toString(), title: title || u.hostname, text: text.slice(0, MAX_CHARS), truncated: text.length > MAX_CHARS };
}
