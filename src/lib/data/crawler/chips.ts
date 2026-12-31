/**
 * 籌碼判定用的官方資料（一個請求就有全市場，抓過的日期不重抓）
 *   上市：證交所 MI_MARGN 融資融券、TWT93U 借券賣出、TWTB4U 當沖、MI_QFIIS 外資持股
 *   上櫃：櫃買中心 margin/balance、margin/sbl、intraday/stat、insti/qfii
 *   集保：股權分散表（每週一次，只提供最新一週，所以每次抓到都存下來才能比較）
 * 融資融券、借券賣出的欄位名稱重複，用固定位置讀，並驗算「前日 ± 當日增減 = 今日餘額」，不符就不採用。
 */
import { cell, col, findTable, type Json, slash, ymd } from "@/lib/data/crawler/daily";
import { clean, fetchJson, parseNum, sleep } from "@/lib/data/crawler/http";
import { alreadyCrawled, logCrawl, type Market } from "@/lib/data/crawler/store";
import { getDb } from "@/lib/data/db";

export type ChipKind = "margin" | "sbl" | "daytrade" | "qfii";
const KIND_LABEL: Record<ChipKind, string> = { margin: "融資融券", sbl: "借券賣出", daytrade: "當沖", qfii: "外資持股" };
type Row = { code: string } & Partial<Record<"margin" | "margin_limit" | "short" | "sbl" | "daytrade" | "foreign_pct", number | null>>;

const DELAY_MS = Number(process.env.DAILY_DELAY_MS ?? 3000);
const isStock = (code: string) => /^\d{4}$/.test(code);

const URLS: Record<Market, Record<ChipKind, (d: string) => string>> = {
  sii: {
    margin: (d) => `https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date=${ymd(d)}&selectType=ALL&response=json`,
    sbl: (d) => `https://www.twse.com.tw/rwd/zh/marginTrading/TWT93U?date=${ymd(d)}&response=json`,
    daytrade: (d) => `https://www.twse.com.tw/rwd/zh/dayTrading/TWTB4U?date=${ymd(d)}&selectType=All&response=json`,
    qfii: (d) => `https://www.twse.com.tw/rwd/zh/fund/MI_QFIIS?date=${ymd(d)}&selectType=ALLBUT0999&response=json`,
  },
  otc: {
    margin: (d) => `https://www.tpex.org.tw/www/zh-tw/margin/balance?date=${slash(d)}&response=json`,
    sbl: (d) => `https://www.tpex.org.tw/www/zh-tw/margin/sbl?date=${slash(d)}&response=json`,
    daytrade: (d) => `https://www.tpex.org.tw/www/zh-tw/intraday/stat?type=Daily&date=${slash(d)}&response=json`,
    qfii: (d) => `https://www.tpex.org.tw/www/zh-tw/insti/qfii?date=${slash(d)}&response=json`,
  },
};

/** 驗算餘額：plus、minus 是當日增減欄位的位置 */
function verify(rows: unknown[][], prev: number, plus: number[], minus: number[], today: number, what: string) {
  let n = 0;
  let ok = 0;
  for (const r of rows.slice(0, 300)) {
    const v = [prev, ...plus, ...minus, today].map((i) => parseNum(cell(r, i)));
    if (v.some((x) => x == null)) continue;
    n++;
    const sum = v[0]! + v.slice(1, 1 + plus.length).reduce<number>((s, x) => s + x!, 0) - v.slice(1 + plus.length, -1).reduce<number>((s, x) => s + x!, 0);
    if (Math.abs(sum - v.at(-1)!) <= 1) ok++;
  }
  if (!n || ok / n < 0.9) throw new Error(`${what}欄位驗算失敗（${ok}/${n} 列相符），官方格式可能改了`);
}

export function parseChips(kind: ChipKind, market: Market, json: Json): Row[] {
  const must = { margin: ["代號", "限額"], sbl: ["代號", "當日還券"], daytrade: ["代號", "當日沖銷交易成交股數"], qfii: ["代號", "持股比率"] }[kind];
  const t = findTable(json, must);
  if (!t || !t.data.length) return [];
  const iCode = col(t.fields, (s) => s.includes("代號"));
  const num = (r: unknown[], i: number) => parseNum(cell(r, i).replace("%", ""));
  let pick: (r: unknown[]) => Omit<Row, "code">;
  if (kind === "margin") {
    // 位置：前資、資買、資賣、現償、今資、資限額、前券、券賣、券買、券償、今券
    const p = market === "sii" ? [5, 2, 3, 4, 6, 7, 11, 9, 8, 10, 12] : [2, 3, 4, 5, 6, 9, 10, 11, 12, 13, 14];
    verify(t.data, p[0], [p[1]], [p[2], p[3]], p[4], "融資");
    verify(t.data, p[6], [p[7]], [p[8], p[9]], p[10], "融券");
    pick = (r) => ({ margin: num(r, p[4]), margin_limit: num(r, p[5]), short: num(r, p[10]) });
  } else if (kind === "sbl") {
    verify(t.data, 8, [9, 11], [10], 12, "借券賣出");
    pick = (r) => ({ sbl: num(r, 12) }); // 股
  } else if (kind === "daytrade") {
    const i = col(t.fields, (s) => s === "當日沖銷交易成交股數");
    pick = (r) => ({ daytrade: num(r, i) }); // 股
  } else {
    const i = col(t.fields, (s) => s.includes("持股比率"));
    pick = (r) => ({ foreign_pct: num(r, i) });
  }
  return t.data.map((r) => ({ code: clean(cell(r, iCode)), ...pick(r) })).filter((r) => isStock(r.code));
}

function save(kind: ChipKind, date: string, rows: Row[]) {
  const cols = { margin: ["margin", "margin_limit", "short"], sbl: ["sbl"], daytrade: ["daytrade"], qfii: ["foreign_pct"] }[kind];
  const stmt = getDb().prepare(
    `INSERT INTO chip_official (code, date, ${cols.join(", ")}) VALUES (@code, @date, ${cols.map((c) => `@${c}`).join(", ")})
     ON CONFLICT(code, date) DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`).join(", ")}`,
  );
  getDb().transaction(() => rows.forEach((r) => stmt.run({ ...r, date })))();
}

/** 抓一天；已有資料就不發請求。回傳這天有沒有資料 */
async function ensureDay(kind: ChipKind, market: Market, date: string): Promise<boolean> {
  if (alreadyCrawled(kind, market, date)) return true;
  try {
    const rows = parseChips(kind, market, await fetchJson<Json>(URLS[market][kind](date)));
    save(kind, date, rows);
    logCrawl(kind, market, date, rows.length ? "ok" : "empty", rows.length);
    return rows.length > 0;
  } catch (err) {
    logCrawl(kind, market, date, "error", 0, err instanceof Error ? err.message : String(err));
    throw err;
  } finally {
    await sleep(DELAY_MS);
  }
}

/**
 * 補齊判定需要的官方資料：每種資料找最近有公布的一天，加上 5 個、20 個交易日前（用來算變化）；
 * 借券賣出另外抓最近 5 天，才看得出是不是連續增加。
 * dates 是交易日，由新到舊。單一來源失敗不影響其他來源，錯誤一起回傳。
 */
export async function ensureChipData(market: Market, dates: string[]): Promise<string[]> {
  const errors: string[] = [];
  for (const kind of ["margin", "sbl", "daytrade", "qfii"] as ChipKind[]) {
    try {
      let at = -1;
      for (let i = 0; i < Math.min(4, dates.length); i++) {
        if (await ensureDay(kind, market, dates[i])) {
          at = i;
          break;
        }
      }
      if (at < 0) {
        errors.push(`${KIND_LABEL[kind]}：最近 4 個交易日都沒有資料`);
        continue;
      }
      const back = { daytrade: [], qfii: [5, 20], margin: [1, 5, 20], sbl: [1, 2, 3, 4, 5, 20] }[kind];
      for (const n of back) if (dates[at + n]) await ensureDay(kind, market, dates[at + n]);
    } catch (err) {
      errors.push(`${KIND_LABEL[kind]}抓取失敗：${err instanceof Error ? err.message : err}`);
    }
  }
  try {
    await ensureHolders();
  } catch (err) {
    errors.push(`集保股權分散抓取失敗：${err instanceof Error ? err.message : err}`);
  }
  return errors;
}

/** 集保股權分散表：分級 15 = 1,000 張以上、17 = 合計 */
export function parseHolders(data: Record<string, string>[]) {
  const out = new Map<string, { code: string; date: string; holders: number | null; big_pct: number | null; big_holders: number | null }>();
  if (!data.length) return [];
  const key = (name: string) => Object.keys(data[0]).find((k) => k.includes(name)) ?? name; // 「資料日期」前面帶有 BOM
  const [kDate, kCode, kLevel, kN, kPct] = ["資料日期", "證券代號", "持股分級", "人數", "占集保庫存數比例"].map(key);
  for (const r of data) {
    const code = clean(r[kCode] ?? "");
    const level = Number(r[kLevel]);
    if (!isStock(code) || (level !== 15 && level !== 17)) continue;
    const d = clean(r[kDate] ?? "");
    const x = out.get(code) ?? { code, date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, holders: null, big_pct: null, big_holders: null };
    if (level === 17) x.holders = parseNum(r[kN]);
    else {
      x.big_pct = parseNum(r[kPct]);
      x.big_holders = parseNum(r[kN]);
    }
    out.set(code, x);
  }
  return [...out.values()];
}

async function ensureHolders() {
  const last = (getDb().prepare(`SELECT MAX(date) d FROM chip_holders`).get() as { d: string | null }).d;
  // 每週五的資料隔天公布：上次的資料還不到 8 天就不用重抓（一次約 6 MB）
  if (last && Date.now() - new Date(`${last}T00:00:00`).getTime() < 8 * 86400_000) return;
  const rows = parseHolders(await fetchJson<Record<string, string>[]>("https://openapi.tdcc.com.tw/v1/opendata/1-5"));
  if (!rows.length) throw new Error("沒有資料");
  const stmt = getDb().prepare(
    `INSERT INTO chip_holders (code, date, holders, big_pct, big_holders) VALUES (@code, @date, @holders, @big_pct, @big_holders)
     ON CONFLICT(code, date) DO UPDATE SET holders = excluded.holders, big_pct = excluded.big_pct, big_holders = excluded.big_holders`,
  );
  getDb().transaction(() => rows.forEach((r) => stmt.run(r)))();
}
