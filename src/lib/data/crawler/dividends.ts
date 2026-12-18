/**
 * 除權除息（配股配息）爬蟲
 *
 *   上市 結果：https://www.twse.com.tw/rwd/zh/exRight/TWT49U?startDate=YYYYMMDD&endDate=YYYYMMDD&response=json
 *              一次可以查一整年；只有「權值＋息值」，息＝現金股利；權、權息要再查詳細資料才知道現金和配股各多少：
 *   上市 詳細：https://www.twse.com.tw/rwd/zh/exRight/TWT49UDetail?STK_NO=代號&T1=YYYYMMDD&response=json
 *              （市場上一年約一百多筆，所以不在批次裡查，打開個股的股利分頁時才補查那一檔）
 *   上櫃 結果：https://www.tpex.org.tw/www/zh-tw/bulletin/exDailyQ?startDate=YYYY/MM/DD&endDate=YYYY/MM/DD&response=json
 *              直接有現金股利與每仟股無償配股
 *   預告（還沒除權息）：上市 TWT48U、上櫃 OpenAPI tpex_exright_prepost
 * 欄位一律用欄名找位置，交易所調整欄位順序也不會讀錯。
 */
import { getDb } from "@/lib/data/db";
import { fetchJson, parseNum, sleep } from "./http";
import type { Market } from "./store";

type Log = (m: string) => void;

export interface DividendRow {
  code: string;
  ex_date: string;
  market: Market;
  kind: "息" | "權" | "權息" | "增資";
  cash: number | null;
  stock_per_k: number | null;
  pre_close: number | null;
  ref_price: number | null;
  value: number | null;
  status: "done" | "upcoming";
  detail_ok: 0 | 1;
}

/** 民國日期 → YYYY-MM-DD：「113年03月18日」「113/03/18」「1131218」 */
export function rocDate(s: string): string | null {
  const t = String(s ?? "").trim();
  let m = t.match(/^(\d{2,3})\D+(\d{1,2})\D+(\d{1,2})/);
  if (!m) m = t.match(/^(\d{3})(\d{2})(\d{2})$/);
  if (!m) return null;
  const y = Number(m[1]) + 1911;
  return `${y}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
}

const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
const col = (fields: string[], ...names: (string | RegExp)[]) =>
  fields.findIndex((f) => names.some((n) => (typeof n === "string" ? f.replace(/\s/g, "") === n.replace(/\s/g, "") : n.test(f))));

// ---------- 上市 ----------

interface TwseJson {
  stat?: string;
  fields?: string[];
  data?: string[][];
}

export async function crawlTwseYear(year: number, log: Log = console.log): Promise<DividendRow[]> {
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const end = `${year}1231` > today ? today : `${year}1231`;
  const j = await fetchJson<TwseJson>(`https://www.twse.com.tw/rwd/zh/exRight/TWT49U?startDate=${year}0101&endDate=${end}&response=json`);
  if (j.stat !== "OK" || !j.fields || !j.data) {
    log(`[股利 ${year} 上市] 沒有資料（${j.stat ?? "格式不同"}）`);
    return [];
  }
  const f = j.fields;
  const iDate = col(f, "資料日期");
  const iCode = col(f, "股票代號");
  const iPre = col(f, "除權息前收盤價");
  const iRef = col(f, "除權息參考價");
  const iVal = col(f, "權值+息值");
  const iKind = col(f, "權/息");
  if ([iDate, iCode, iPre, iRef, iVal, iKind].some((i) => i < 0)) throw new Error(`證交所除權息表欄位和預期不同：${f.join("、")}`);
  const out: DividendRow[] = [];
  for (const r of j.data) {
    const ex = rocDate(r[iDate]);
    const kind = String(r[iKind]).trim() as DividendRow["kind"];
    if (!ex || !["息", "權", "權息"].includes(kind)) continue;
    const pre = parseNum(r[iPre]);
    const ref = parseNum(r[iRef]);
    const val = parseNum(r[iVal]);
    out.push({
      code: String(r[iCode]).trim(),
      ex_date: ex,
      market: "sii",
      kind,
      // 息：權值＋息值就是現金股利；權、權息先留空，等詳細資料
      cash: kind === "息" ? val : null,
      stock_per_k: null,
      pre_close: pre,
      ref_price: ref,
      value: val,
      status: "done",
      detail_ok: kind === "息" ? 1 : 0,
    });
  }
  log(`[股利 ${year} 上市] ${out.length} 筆`);
  return out;
}

/** 上市的權／權息：查詳細資料拆出現金股利與配股；回傳 null 代表查不到 */
export async function twseDetail(code: string, exDate: string): Promise<{ cash: number; stockPerK: number; capital: number } | null> {
  const j = await fetchJson<TwseJson>(
    `https://www.twse.com.tw/rwd/zh/exRight/TWT49UDetail?STK_NO=${encodeURIComponent(code)}&T1=${exDate.replace(/-/g, "")}&response=json`,
  );
  const f = j.fields ?? [];
  const row = j.data?.[0];
  if (!row) return null;
  const iCash = col(f, /現金股利/);
  const iStock = col(f, /每千股無償配股/);
  const iCap = col(f, /現金增資/);
  const n = (i: number) => (i < 0 ? 0 : (parseNum(String(row[i] ?? "").replace(/[^\d.\-]/g, "")) ?? 0));
  return { cash: n(iCash), stockPerK: n(iStock), capital: n(iCap) };
}

// ---------- 上櫃 ----------

interface TpexJson {
  tables?: { fields?: string[]; data?: string[][] }[];
}

export async function crawlTpexYear(year: number, log: Log = console.log): Promise<DividendRow[]> {
  const j = await fetchJson<TpexJson>(
    `https://www.tpex.org.tw/www/zh-tw/bulletin/exDailyQ?startDate=${year}/01/01&endDate=${year}/12/31&response=json`,
  );
  const t = j.tables?.[0];
  if (!t?.fields || !t.data) {
    log(`[股利 ${year} 上櫃] 沒有資料`);
    return [];
  }
  const f = t.fields;
  const iDate = col(f, "除權息日期");
  const iCode = col(f, "代號");
  const iPre = col(f, "除權息前收盤價");
  const iRef = col(f, "除權息參考價");
  const iVal = col(f, "權值+息值");
  const iKind = col(f, "權/息");
  const iCash = col(f, "現金股利");
  const iStock = col(f, "每仟股無償配股");
  if ([iDate, iCode, iPre, iRef, iKind, iCash, iStock].some((i) => i < 0)) throw new Error(`櫃買中心除權息表欄位和預期不同：${f.join("、")}`);
  const out: DividendRow[] = [];
  for (const r of t.data) {
    const ex = rocDate(r[iDate]);
    if (!ex) continue;
    const cash = parseNum(r[iCash]) ?? 0;
    const stock = parseNum(r[iStock]) ?? 0;
    const k = String(r[iKind]).replace(/除/g, "").trim();
    out.push({
      code: String(r[iCode]).trim(),
      ex_date: ex,
      market: "otc",
      kind: cash <= 0 && stock <= 0 ? "增資" : cash > 0 && stock > 0 ? "權息" : stock > 0 ? "權" : k === "權" ? "權" : "息",
      cash: r6(cash),
      stock_per_k: r6(stock),
      pre_close: parseNum(r[iPre]),
      ref_price: parseNum(r[iRef]),
      value: iVal >= 0 ? parseNum(r[iVal]) : null,
      status: "done",
      detail_ok: 1,
    });
  }
  log(`[股利 ${year} 上櫃] ${out.length} 筆`);
  return out;
}

// ---------- 預告 ----------

export async function crawlUpcoming(log: Log = console.log): Promise<DividendRow[]> {
  const out: DividendRow[] = [];
  try {
    const j = await fetchJson<TwseJson>("https://www.twse.com.tw/rwd/zh/exRight/TWT48U?response=json");
    const f = j.fields ?? [];
    const iDate = col(f, "除權除息日期");
    const iCode = col(f, "股票代號");
    const iKind = col(f, "除權息");
    const iStock = col(f, "無償配股率");
    const iCash = col(f, "現金股利");
    if ([iDate, iCode, iKind, iStock, iCash].every((i) => i >= 0))
      for (const r of j.data ?? []) {
        const ex = rocDate(r[iDate]);
        if (!ex) continue;
        const cash = parseNum(r[iCash]); // 「待公告」→ null
        const stock = (parseNum(r[iStock]) ?? 0) * 1000;
        const kind = String(r[iKind]).trim();
        if ((cash ?? 0) <= 0 && stock <= 0 && cash !== null) continue; // 只有現金增資
        out.push({
          code: String(r[iCode]).trim(),
          ex_date: ex,
          market: "sii",
          kind: kind === "權息" ? "權息" : kind === "權" ? "權" : "息",
          cash,
          stock_per_k: r6(stock),
          pre_close: null,
          ref_price: null,
          value: null,
          status: "upcoming",
          detail_ok: 1,
        });
      }
    else log(`[股利 預告 上市] 欄位和預期不同：${f.join("、")}`);
  } catch (err) {
    log(`[股利 預告 上市] 失敗：${err instanceof Error ? err.message : err}`);
  }
  try {
    const list = await fetchJson<Record<string, string>[]>("https://www.tpex.org.tw/openapi/v1/tpex_exright_prepost");
    for (const r of Array.isArray(list) ? list : []) {
      const ex = rocDate(r.ExRrightsExDividendDate ?? r.ExRightsExDividendDate ?? "");
      if (!ex) continue;
      const cash = parseNum(r.CashDividend) ?? 0;
      const stock = (parseNum(r.StockDividendRatio) ?? 0) * 1000;
      if (cash <= 0 && stock <= 0) continue;
      out.push({
        code: String(r.SecuritiesCompanyCode ?? "").trim(),
        ex_date: ex,
        market: "otc",
        kind: cash > 0 && stock > 0 ? "權息" : stock > 0 ? "權" : "息",
        cash: r6(cash),
        stock_per_k: r6(stock),
        pre_close: null,
        ref_price: null,
        value: null,
        status: "upcoming",
        detail_ok: 1,
      });
    }
  } catch (err) {
    log(`[股利 預告 上櫃] 失敗：${err instanceof Error ? err.message : err}`);
  }
  log(`[股利 預告] ${out.length} 筆`);
  return out;
}

// ---------- 存檔 ----------

export function saveDividends(rows: DividendRow[]): number {
  const db = getDb();
  // 已經除權息的資料不會被預告蓋掉；已經查過詳細資料的不會被批次資料蓋回「待查」
  const stmt = db.prepare(
    `INSERT INTO dividends (code, ex_date, market, kind, cash, stock_per_k, pre_close, ref_price, value, status, detail_ok)
     VALUES (@code, @ex_date, @market, @kind, @cash, @stock_per_k, @pre_close, @ref_price, @value, @status, @detail_ok)
     ON CONFLICT(code, ex_date) DO UPDATE SET
       market = excluded.market, pre_close = excluded.pre_close, ref_price = excluded.ref_price, value = excluded.value,
       kind = CASE WHEN dividends.detail_ok = 1 AND excluded.detail_ok = 0 THEN dividends.kind ELSE excluded.kind END,
       cash = CASE WHEN dividends.detail_ok = 1 AND excluded.detail_ok = 0 THEN dividends.cash ELSE excluded.cash END,
       stock_per_k = CASE WHEN dividends.detail_ok = 1 AND excluded.detail_ok = 0 THEN dividends.stock_per_k ELSE excluded.stock_per_k END,
       detail_ok = MAX(dividends.detail_ok, excluded.detail_ok),
       status = excluded.status, fetched_at = datetime('now','localtime')
     WHERE NOT (dividends.status = 'done' AND excluded.status = 'upcoming')`,
  );
  let n = 0;
  db.transaction(() => {
    for (const r of rows) n += stmt.run(r).changes;
  })();
  return n;
}

/** 批次：指定年份的上市＋上櫃除權息結果，加上預告 */
export async function crawlDividends(years: number[], log: Log = console.log): Promise<number> {
  let total = 0;
  for (const y of years) {
    for (const fn of [crawlTwseYear, crawlTpexYear]) {
      try {
        total += saveDividends(await fn(y, log));
      } catch (err) {
        log(`[股利 ${y}] 失敗：${err instanceof Error ? err.message : err}`);
      }
      await sleep(1500);
    }
  }
  total += saveDividends(await crawlUpcoming(log));
  return total;
}

/** 打開個股股利分頁時：補查這一檔上市的權／權息詳細資料（通常 0～3 筆） */
export async function ensureDividendDetails(code: string): Promise<number> {
  const db = getDb();
  const rows = db
    .prepare(`SELECT ex_date, value, pre_close, kind FROM dividends WHERE code = ? AND detail_ok = 0 ORDER BY ex_date DESC LIMIT 6`)
    .all(code) as { ex_date: string; value: number | null; pre_close: number | null; kind: string }[];
  let n = 0;
  for (const r of rows) {
    const d = await twseDetail(code, r.ex_date).catch(() => null);
    if (!d) continue;
    const kind = d.cash <= 0 && d.stockPerK <= 0 ? "增資" : d.cash > 0 && d.stockPerK > 0 ? "權息" : d.stockPerK > 0 ? "權" : "息";
    db.prepare(`UPDATE dividends SET cash = ?, stock_per_k = ?, kind = ?, detail_ok = 1 WHERE code = ? AND ex_date = ?`).run(
      r6(d.cash),
      r6(d.stockPerK),
      kind,
      code,
      r.ex_date,
    );
    n++;
    await sleep(800);
  }
  return n;
}
