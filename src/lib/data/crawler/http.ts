import iconv from "iconv-lite";

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36";

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** MOPS 對頻繁查詢很敏感，每次請求之間至少間隔這麼久（毫秒） */
export const MOPS_DELAY_MS = Number(process.env.MOPS_DELAY_MS ?? 3500);

export class CrawlError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
  }
}

interface FetchOpts {
  method?: "GET" | "POST";
  form?: Record<string, string | number>;
  referer?: string;
  /** 不指定時自動判斷（看 <meta charset>，預設 big5 用於舊版 MOPS 靜態頁） */
  encoding?: string;
  retries?: number;
}

function detectCharset(buf: Buffer): string {
  const head = buf.subarray(0, 2048).toString("latin1").toLowerCase();
  const m = head.match(/charset\s*=\s*["']?([a-z0-9_-]+)/);
  if (!m) return "utf-8";
  const cs = m[1];
  if (cs === "ms950" || cs === "cp950" || cs === "big5") return "big5";
  return cs;
}

/** MOPS 被擋/過量查詢時回傳的頁面特徵 */
function looksThrottled(text: string): boolean {
  return /查詢過於頻繁|請稍後再查詢|FOR SECURITY REASONS|THE PAGE CANNOT BE ACCESSED|Too Many Requests/i.test(
    text,
  );
}

export async function fetchText(url: string, opts: FetchOpts = {}): Promise<string> {
  const { method = "GET", form, referer, encoding, retries = 3 } = opts;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const headers: Record<string, string> = {
        "User-Agent": UA,
        Accept: "text/html,application/json;q=0.9,*/*;q=0.8",
        "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.6",
      };
      if (referer) headers.Referer = referer;
      let body: string | undefined;
      if (form) {
        headers["Content-Type"] = "application/x-www-form-urlencoded";
        body = new URLSearchParams(
          Object.entries(form).map(([k, v]) => [k, String(v)]),
        ).toString();
      }

      const res = await fetch(url, {
        method: form ? "POST" : method,
        headers,
        body,
        signal: AbortSignal.timeout(30_000),
      });
      if (res.status === 404) throw new CrawlError(`404 Not Found: ${url}`, 404);
      if (!res.ok) throw new CrawlError(`HTTP ${res.status}: ${url}`, res.status);

      const buf = Buffer.from(await res.arrayBuffer());
      const text = iconv.decode(buf, encoding ?? detectCharset(buf));
      if (looksThrottled(text)) {
        throw new CrawlError("被 MOPS 限流（查詢過於頻繁），稍後重試", 429);
      }
      return text;
    } catch (err) {
      lastErr = err;
      if (err instanceof CrawlError && err.status === 404) throw err;
      if (attempt < retries) {
        const wait = err instanceof CrawlError && err.status === 429 ? 30_000 : 3000 * attempt;
        await sleep(wait);
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export async function fetchJson<T = unknown>(url: string): Promise<T> {
  const text = await fetchText(url, { encoding: "utf-8" });
  return JSON.parse(text.replace(/^﻿/, "")) as T;
}

/** "1,234,567" / " -12.3 " / "--" → number | null */
export function parseNum(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).replace(/[,\s ]/g, "").replace(/[（(]/g, "-").replace(/[）)]/g, "");
  if (s === "" || s === "-" || s === "--" || s === "—" || /^n\/?a$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export const clean = (s: string) => s.replace(/[\s 　]+/g, "").trim();
