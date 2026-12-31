/**
 * 每日歷史資料：收盤行情、三大法人買賣超（一天一個請求就有全市場）
 *   上市收盤：https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=YYYYMMDD&type=ALLBUT0999&response=json
 *   上市法人：https://www.twse.com.tw/rwd/zh/fund/T86?date=YYYYMMDD&selectType=ALLBUT0999&response=json
 *   上櫃收盤：https://www.tpex.org.tw/www/zh-tw/afterTrading/otc?date=YYYY/MM/DD&type=EW&response=json
 *   上櫃法人：https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade?type=Daily&sect=EW&date=YYYY/MM/DD&response=json
 * 假日或尚未收盤時回傳空陣列。
 */
import { clean, fetchJson, parseNum } from "@/lib/data/crawler/http";
import type { QuoteRow } from "@/lib/data/crawler/quotes";
import type { Market } from "@/lib/data/crawler/store";

export interface InstRow {
  code: string;
  date: string;
  foreign_net: number | null; // 外資（不含外資自營商）買賣超股數
  trust_net: number | null; // 投信
  dealer_net: number | null; // 自營商（合計）
  total_net: number | null; // 三大法人合計
}

export type Json = Record<string, unknown>;
interface Table {
  fields: string[];
  data: unknown[][];
}

export const ymd = (d: string) => d.replace(/-/g, ""); // 2026-10-16 → 20261016
export const slash = (d: string) => d.replace(/-/g, "/"); // → 2026/10/16
const rocSlash = (d: string) => {
  const [y, m, dd] = d.split("-");
  return `${Number(y) - 1911}/${m}/${dd}`; // → 115/10/16
};
const isStock = (code: string) => /^\d{4}$/.test(code);

/** 取出回應裡所有表格：新版 {tables:[{fields,data}]}、T86 {fields,data}、舊版 {fields9,data9} */
function tablesOf(json: Json): Table[] {
  const out: Table[] = [];
  if (Array.isArray(json.tables)) {
    for (const t of json.tables as Json[]) {
      if (Array.isArray(t.fields) && Array.isArray(t.data)) out.push({ fields: t.fields as string[], data: t.data as unknown[][] });
    }
  }
  if (Array.isArray(json.fields) && Array.isArray(json.data)) {
    out.push({ fields: json.fields as string[], data: json.data as unknown[][] });
  }
  for (const k of Object.keys(json)) {
    const m = k.match(/^fields(\d+)$/);
    if (m && Array.isArray(json[k]) && Array.isArray(json[`data${m[1]}`])) {
      out.push({ fields: json[k] as string[], data: json[`data${m[1]}`] as unknown[][] });
    }
  }
  return out;
}

export function findTable(json: Json, must: string[]): Table | null {
  return tablesOf(json).find((t) => must.every((m) => t.fields.some((f) => clean(f).includes(m)))) ?? null;
}

export function col(fields: string[], pred: (f: string) => boolean): number {
  return fields.map(clean).findIndex(pred);
}

export const cell = (row: unknown[], i: number) => (i >= 0 ? String(row[i] ?? "") : "");

// ---------- 收盤行情 ----------

function parsePriceTable(t: Table, date: string, codeKey: string, closeKey: string): QuoteRow[] {
  const f = t.fields;
  const iCode = col(f, (s) => s === codeKey || s.includes(codeKey));
  const iName = col(f, (s) => s.includes("名稱"));
  const iClose = col(f, (s) => s === closeKey || s.startsWith(closeKey));
  const iOpen = col(f, (s) => s.startsWith("開盤"));
  const iHigh = col(f, (s) => s.startsWith("最高"));
  const iLow = col(f, (s) => s.startsWith("最低"));
  const iVol = col(f, (s) => s.startsWith("成交股數"));
  const iVal = col(f, (s) => s.startsWith("成交金額"));
  const iSign = col(f, (s) => s.startsWith("漲跌(+/-)"));
  const iDiff = iSign >= 0 ? col(f, (s) => s.startsWith("漲跌價差")) : col(f, (s) => s === "漲跌");

  const rows: QuoteRow[] = [];
  for (const r of t.data) {
    const code = clean(cell(r, iCode));
    if (!isStock(code)) continue;
    let change = parseNum(cell(r, iDiff).replace(/[+＋]/g, ""));
    if (iSign >= 0 && change != null && /-|－/.test(cell(r, iSign))) change = -Math.abs(change);
    rows.push({
      code,
      name: clean(cell(r, iName)) || code,
      date,
      open: parseNum(cell(r, iOpen)),
      high: parseNum(cell(r, iHigh)),
      low: parseNum(cell(r, iLow)),
      close: parseNum(cell(r, iClose)),
      change,
      volume: parseNum(cell(r, iVol)),
      value: parseNum(cell(r, iVal)),
    });
  }
  return rows;
}

async function pricesTwse(date: string): Promise<QuoteRow[]> {
  const json = await fetchJson<Json>(
    `https://www.twse.com.tw/rwd/zh/afterTrading/MI_INDEX?date=${ymd(date)}&type=ALLBUT0999&response=json`,
  );
  const t = findTable(json, ["證券代號", "收盤價"]);
  return t ? parsePriceTable(t, date, "證券代號", "收盤價") : [];
}

async function pricesTpex(date: string): Promise<QuoteRow[]> {
  try {
    const json = await fetchJson<Json>(
      `https://www.tpex.org.tw/www/zh-tw/afterTrading/otc?date=${slash(date)}&type=EW&response=json`,
    );
    const t = findTable(json, ["代號", "收盤"]);
    if (t) return parsePriceTable(t, date, "代號", "收盤");
  } catch {
    /* 改試舊版網址 */
  }
  // 舊版：aaData 固定欄位 [代號, 名稱, 收盤, 漲跌, 開盤, 最高, 最低, 均價, 成交股數, 成交金額, 成交筆數, ...]
  const old = await fetchJson<Json>(
    `https://www.tpex.org.tw/web/stock/aftertrading/daily_close_quotes/stk_quote_result.php?l=zh-tw&d=${rocSlash(date)}&o=json`,
  );
  const data = (old.aaData ?? []) as unknown[][];
  return data
    .filter((r) => isStock(clean(cell(r, 0))))
    .map((r) => ({
      code: clean(cell(r, 0)),
      name: clean(cell(r, 1)),
      date,
      close: parseNum(cell(r, 2)),
      change: parseNum(cell(r, 3).replace(/[+＋]/g, "")),
      open: parseNum(cell(r, 4)),
      high: parseNum(cell(r, 5)),
      low: parseNum(cell(r, 6)),
      volume: parseNum(cell(r, 8)),
      value: parseNum(cell(r, 9)),
    }));
}

export function crawlPricesDay(market: Market, date: string) {
  return market === "sii" ? pricesTwse(date) : pricesTpex(date);
}

// ---------- 三大法人 ----------

/**
 * 櫃買中心的欄位名稱只寫「買進股數／賣出股數／買賣超股數」，沒有標明法人別，
 * 改用固定位置（與櫃買舊版 aaData 相同的 24 欄順序）：
 *   0 代號, 1 名稱, 2-4 外資(不含外資自營商), 5-7 外資自營商, 8-10 外資合計,
 *   11-13 投信, 14-16 自營商(自行), 17-19 自營商(避險), 20-22 自營商合計, 23 三大法人合計
 * 並驗算「外資合計 + 投信 + 自營商合計 = 三大法人合計」，不符就不採用，避免存錯。
 */
function parseInstByPosition(t: Table, date: string): InstRow[] {
  // 休市日櫃買會回傳空表（0 列），當成沒有資料，不算錯誤
  if (t.data.length === 0) return [];
  if (t.fields.length < 24) throw new Error(`法人資料欄位數 ${t.fields.length} 不符預期：${t.fields.join("、")}`);
  const num = (r: unknown[], i: number) => parseNum(cell(r, i));
  let checked = 0;
  let ok = 0;
  for (const r of t.data) {
    const all = [num(r, 10), num(r, 13), num(r, 22), num(r, 23)];
    if (all.some((x) => x == null)) continue;
    checked++;
    if (Math.abs(all[0]! + all[1]! + all[2]! - all[3]!) <= 1) ok++;
    if (checked >= 200) break;
  }
  if (checked === 0 || ok / checked < 0.95) {
    throw new Error(`法人資料驗算失敗（${ok}/${checked} 列相符），欄位：${t.fields.join("、")}`);
  }
  const rows: InstRow[] = [];
  for (const r of t.data) {
    const code = clean(cell(r, 0));
    if (!isStock(code)) continue;
    rows.push({
      code,
      date,
      foreign_net: num(r, 4),
      trust_net: num(r, 13),
      dealer_net: num(r, 22),
      total_net: num(r, 23),
    });
  }
  return rows;
}

function parseInstTable(t: Table, date: string): InstRow[] {
  const f = t.fields;
  // 欄位名稱沒有標法人別（櫃買格式）→ 用位置解析
  const named = f.some((s) => clean(s).includes("投信"));
  if (!named) return parseInstByPosition(t, date);
  const iCode = col(f, (s) => s.includes("代號"));
  const iForeign =
    col(f, (s) => s.includes("買賣超") && (s.includes("外陸資") || s.includes("外資及陸資")) && s.includes("不含")) >= 0
      ? col(f, (s) => s.includes("買賣超") && (s.includes("外陸資") || s.includes("外資及陸資")) && s.includes("不含"))
      : col(f, (s) => s.includes("買賣超") && s.includes("外資") && !s.includes("自營商"));
  const iTrust = col(f, (s) => s.includes("投信") && s.includes("買賣超"));
  const iDealer = col(
    f,
    (s) =>
      s.includes("自營商") && s.includes("買賣超") && !s.includes("外資") && !s.includes("自行") && !s.includes("避險"),
  );
  const iTotal = col(f, (s) => s.includes("三大法人") && s.includes("買賣超"));
  if (iCode < 0 || (iForeign < 0 && iTotal < 0)) throw new Error(`法人資料欄位無法辨識：${f.join("、")}`);

  const rows: InstRow[] = [];
  for (const r of t.data) {
    const code = clean(cell(r, iCode));
    if (!isStock(code)) continue;
    rows.push({
      code,
      date,
      foreign_net: parseNum(cell(r, iForeign)),
      trust_net: parseNum(cell(r, iTrust)),
      dealer_net: parseNum(cell(r, iDealer)),
      total_net: parseNum(cell(r, iTotal)),
    });
  }
  return rows;
}

async function instTwse(date: string): Promise<InstRow[]> {
  const json = await fetchJson<Json>(
    `https://www.twse.com.tw/rwd/zh/fund/T86?date=${ymd(date)}&selectType=ALLBUT0999&response=json`,
  );
  const t = findTable(json, ["代號", "買賣超"]);
  return t ? parseInstTable(t, date) : [];
}

async function instTpex(date: string): Promise<InstRow[]> {
  const json = await fetchJson<Json>(
    `https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade?type=Daily&sect=EW&date=${slash(date)}&response=json`,
  );
  const t = findTable(json, ["代號", "買賣超"]);
  if (t) return parseInstTable(t, date);
  // 舊版網址：aaData 固定 24 欄
  const old = await fetchJson<Json>(
    `https://www.tpex.org.tw/web/stock/3insti/daily_trade/3itrade_hedge_result.php?l=zh-tw&se=EW&t=D&d=${rocSlash(date)}&o=json`,
  );
  const data = (old.aaData ?? []) as unknown[][];
  if (!data.length) return [];
  return parseInstByPosition({ fields: Array.from({ length: data[0].length }, (_, i) => `c${i}`), data }, date);
}

export function crawlInstDay(market: Market, date: string) {
  return market === "sii" ? instTwse(date) : instTpex(date);
}

/** from ~ to 之間的平日（YYYY-MM-DD） */
export function weekdays(from: string, to: string): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00`);
  const end = new Date(`${to}T00:00:00`);
  while (d <= end) {
    const w = d.getDay();
    if (w !== 0 && w !== 6) {
      out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
    }
    d.setDate(d.getDate() + 1);
  }
  return out;
}
