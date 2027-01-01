/**
 * 現金流量表與資產負債表（公開資訊觀測站）
 *   全市場彙總（一季一個市場兩個請求）：t163sb20 現金流量、t163sb05 資產負債總額與每股淨值
 *   逐檔明細（一份報表同時附去年同期）：t164sb03 資產負債表（存貨、應收、應付）、t164sb05 現金流量表（資本支出、折舊）
 * 現金流量是「年初至該季的累計值」，單季在 lib/data/statements 換算；資產負債是季底餘額。金額單位千元。
 */
import * as cheerio from "cheerio";
import { clean, fetchText, MOPS_DELAY_MS, parseNum, sleep } from "@/lib/data/crawler/http";
import { alreadyCrawled, logCrawl, type Market, MARKET_LABEL, MARKETS } from "@/lib/data/crawler/store";
import { getDb } from "@/lib/data/db";

const HOST = "https://mopsov.twse.com.tw";
export const FIELDS = [
  "cfo", "cfi", "cff", "capex", "depreciation", "cash", "current_assets", "assets", "current_liab", "liab", "equity", "equity_parent", "bvps",
  "receivables", "inventory", "prepaid", "payables",
] as const;
export type StmtField = (typeof FIELDS)[number];
export type StmtRow = { code: string; year: number; quarter: number } & Partial<Record<StmtField, number | null>>;

async function post(page: string, form: Record<string, string | number>): Promise<string> {
  const html = await fetchText(`${HOST}/mops/web/ajax_${page}`, { form: { encodeURIComponent: 1, step: 1, firstin: 1, off: 1, ...form }, referer: `${HOST}/mops/web/${page}` });
  if (/Unreachable Server/i.test(html)) throw new Error("公開資訊觀測站暫時沒有回應，請稍後再試");
  return html;
}

/** 只寫有值的欄位，不會用空值蓋掉另一個來源的資料 */
export function saveStatements(rows: StmtRow[]) {
  const stmt = getDb().prepare(
    `INSERT INTO fin_statement (code, year, quarter, ${FIELDS.join(", ")}) VALUES (@code, @year, @quarter, ${FIELDS.map((f) => `@${f}`).join(", ")})
     ON CONFLICT(code, year, quarter) DO UPDATE SET ${FIELDS.map((f) => `${f} = COALESCE(excluded.${f}, fin_statement.${f})`).join(", ")}`,
  );
  const empty = Object.fromEntries(FIELDS.map((f) => [f, null]));
  getDb().transaction(() => rows.forEach((r) => stmt.run({ ...empty, ...r })))();
}

// ---------- 全市場彙總 ----------

type Pick = Partial<Record<StmtField, (h: string) => boolean>>;
const CASH_COLS: Pick = {
  cfo: (h) => h.startsWith("營業活動之淨現金流"),
  cfi: (h) => h.startsWith("投資活動之淨現金流"),
  cff: (h) => h.startsWith("籌資活動之淨現金流"),
  cash: (h) => h.startsWith("期末現金"),
};
const BALANCE_COLS: Pick = {
  current_assets: (h) => h === "流動資產",
  assets: (h) => /^資產總[計額]$/.test(h),
  current_liab: (h) => h === "流動負債",
  liab: (h) => /^負債總[計額]$/.test(h),
  equity: (h) => /^權益總[計額]$/.test(h),
  equity_parent: (h) => h.startsWith("歸屬於母公司業主") && h.includes("權益"),
  bvps: (h) => h === "每股參考淨值",
};

export function parseSummary(html: string, kind: "cash" | "balance", year: number, quarter: number): StmtRow[] {
  const $ = cheerio.load(html);
  const cols = kind === "cash" ? CASH_COLS : BALANCE_COLS;
  const out = new Map<string, StmtRow>();
  $("table").each((_, table) => {
    const $t = $(table);
    if ($t.find("table").length) return;
    const trs = $t.find("tr").toArray();
    const head = trs.find((tr) => $(tr).children("th").length >= 3);
    if (!head) return;
    const h = $(head).children("th").toArray().map((th) => clean($(th).text()));
    const iCode = h.indexOf("公司代號");
    if (iCode < 0) return;
    const idx = Object.entries(cols).map(([f, test]) => [f as StmtField, h.findIndex(test!)] as const).filter(([, i]) => i >= 0);
    if (!idx.length) return;
    for (const tr of trs) {
      const c = $(tr).children("td").toArray().map((td) => $(td).text());
      const code = clean(c[iCode] ?? "");
      if (!/^\d{4,6}[A-Z]?$/.test(code) || out.has(code)) continue;
      out.set(code, { code, year, quarter, ...Object.fromEntries(idx.map(([f, i]) => [f, parseNum(c[i])])) });
    }
  });
  return [...out.values()];
}

/** 一季的全市場現金流量與資產負債總額 */
export async function crawlStatementQuarter(year: number, quarter: number, opts: { force?: boolean; log?: (m: string) => void } = {}): Promise<number> {
  const { force = false, log = console.log } = opts;
  const period = `${year}Q${quarter}`;
  let total = 0;
  for (const market of MARKETS as Market[]) {
    const tag = `[現金流與資產負債 ${period} ${MARKET_LABEL[market]}]`;
    if (!force && alreadyCrawled("statements", market, period)) {
      log(`${tag} 已有資料，略過`);
      continue;
    }
    try {
      const form = { isQuery: "Y", TYPEK: market, year: year - 1911, season: String(quarter).padStart(2, "0") };
      let n = 0;
      for (const [page, kind] of [["t163sb20", "cash"], ["t163sb05", "balance"]] as const) {
        const rows = parseSummary(await post(page, form), kind, year, quarter);
        await sleep(MOPS_DELAY_MS);
        if (!rows.length) {
          n = 0;
          break; // 兩張都要有才算完成，下次會重抓
        }
        saveStatements(rows);
        n = rows.length;
      }
      logCrawl("statements", market, period, n ? "ok" : "empty", n);
      log(`${tag} ${n ? `寫入 ${n} 筆` : "沒有資料（可能尚未公布）"}`);
      total += n;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logCrawl("statements", market, period, "error", 0, msg);
      log(`${tag} 失敗：${msg}`);
    }
  }
  return total;
}

// ---------- 逐檔明細 ----------

/** 「115年09月30日」「115年01月01日至115年09月30日」「114年度」→ 年、季；不是曆年制的期間回傳 null */
export function parsePeriod(s: string): { year: number; quarter: number } | null {
  const full = s.match(/^(\d{2,3})年度$/);
  if (full) return { year: Number(full[1]) + 1911, quarter: 4 };
  const m = s.match(/^(?:(\d{2,3})年(\d{2})月\d{2}日至)?(\d{2,3})年(\d{2})月(\d{2})日$/);
  if (!m) return null;
  if (m[1] && (m[1] !== m[3] || m[2] !== "01")) return null; // 要從年初累計
  const month = Number(m[4]);
  return month % 3 === 0 ? { year: Number(m[3]) + 1911, quarter: month / 3 } : null;
}

const name = (s: string) => s.replace(/[\s\u3000]+/g, "").replace(/[─—–\-]/g, "－");
const ONE: [StmtField, RegExp][] = [
  ["cash", /^現金及約當現金$/],
  ["inventory", /^存貨(淨額|合計)?$/],
  ["prepaid", /^預付款項(合計)?$/],
  ["current_assets", /^流動資產(合計|總[計額])$/],
  ["assets", /^資產總[計額]$/],
  ["current_liab", /^流動負債(合計|總[計額])$/],
  ["liab", /^負債總[計額]$/],
  ["equity", /^權益總[計額]$/],
  ["equity_parent", /^歸屬於母公司業主之權益合計$/],
  ["cfo", /^營業活動之淨現金流入（流出）$/],
  ["cfi", /^投資活動之淨現金流入（流出）$/],
  ["cff", /^籌資活動之淨現金流入（流出）$/],
  ["capex", /^取得不動產、廠房及設備$/],
  ["depreciation", /^折舊費用$/],
];
/** 要加總的科目（不含「其他應收款」「其他應付款」） */
const SUM: [StmtField, RegExp][] = [
  ["receivables", /^應收(票據|帳款|款項)(－關係人)?(淨額)?$/],
  ["payables", /^應付(票據|帳款|款項)(－關係人)?$/],
];

/** 解析一份報表，每個期間（本季、去年同期…）一列 */
export function parseStatement(html: string, code: string): StmtRow[] {
  const $ = cheerio.load(html);
  let rows: StmtRow[] = [];
  $("table").each((_, table) => {
    if (rows.length) return;
    const lines = $(table)
      .find("tr")
      .toArray()
      .map((tr) => $(tr).children("td,th").toArray().map((c, i) => (i === 0 ? name($(c).text()) : clean($(c).text())))); // 只有科目名稱要統一橫線，數字的負號不能動
    const at = lines.findIndex((l) => l[0] === "會計項目" && l.length >= 2);
    if (at < 0) return;
    const periods = lines[at].slice(1).map(parsePeriod);
    if (!periods.some(Boolean)) return;
    // 資產負債表每期兩欄（金額、%），現金流量表每期一欄
    const step = lines[at + 1]?.some((c) => c === "%") ? 2 : 1;
    const vals = periods.map(() => ({}) as Partial<Record<StmtField, number>>);
    const seen = new Set<string>();
    for (const l of lines.slice(at + 1)) {
      if (l.length < 1 + periods.length * step || seen.has(l[0])) continue; // 同名科目只取第一次（後面是附註或小計）
      const one = ONE.find(([, re]) => re.test(l[0]));
      const sum = SUM.find(([, re]) => re.test(l[0]));
      if (!one && !sum) continue;
      seen.add(l[0]);
      periods.forEach((_, i) => {
        const v = parseNum(l[1 + i * step]);
        if (v == null) return;
        if (one) vals[i][one[0]] = v;
        else if (sum) vals[i][sum[0]] = (vals[i][sum[0]] ?? 0) + v;
      });
    }
    rows = periods.flatMap((p, i) => (p && Object.keys(vals[i]).length ? [{ code, ...p, ...vals[i] }] : []));
  });
  return rows;
}

const DETAIL_QUARTERS = 4; // 抓 4 季，每份附去年同期，合起來就有 8 季

/**
 * 是不是金融業（產業別欄位不可靠，用報表格式判斷）：
 *   銀行、保險、金控的資產負債表不分流動／非流動；證券業有收益，但沒有營業成本和毛利
 */
export function isFinancial(code: string): boolean {
  const r = getDb()
    .prepare(
      `SELECT COUNT(f.cost) AS cost, COUNT(f.gross_profit) AS gross, COUNT(f.revenue) AS revenue, COUNT(s.assets) AS assets, COUNT(s.current_assets) AS current
       FROM financials f LEFT JOIN fin_statement s ON s.code = f.code AND s.year = f.year AND s.quarter = f.quarter WHERE f.code = ?`,
    )
    .get(code) as { cost: number; gross: number; revenue: number; assets: number; current: number };
  if (r.assets > 0 && r.current === 0) return true;
  return r.cost === 0 && r.gross === 0 && r.revenue > 0;
}

/** 這檔還缺哪幾季的明細（依已公布的季報，新到舊）。金融業的報表沒有存貨、應收這些科目，不用抓 */
export function missingDetail(code: string): { year: number; quarter: number }[] {
  if (isFinancial(code)) return [];
  return getDb()
    .prepare(
      `SELECT f.year, f.quarter FROM (SELECT year, quarter FROM financials WHERE code = ? ORDER BY year DESC, quarter DESC LIMIT ${DETAIL_QUARTERS}) f
       LEFT JOIN fin_detail_log d ON d.code = ? AND d.year = f.year AND d.quarter = f.quarter
       WHERE d.code IS NULL ORDER BY f.year DESC, f.quarter DESC`,
    )
    .all(code, code) as { year: number; quarter: number }[];
}

const g = globalThis as { __stmtQueue?: Promise<unknown> };

/** 補齊一檔的明細。一次只抓一檔（避免被限流）；畫面關掉（signal）就停，抓到的季會留著 */
export function ensureDetail(code: string, signal?: AbortSignal): Promise<void> {
  const run = async () => {
    for (const q of missingDetail(code)) {
      if (signal?.aborted) return;
      const form = { queryName: "co_id", inpuType: "co_id", TYPEK: "all", isnew: "false", co_id: code, year: q.year - 1911, season: String(q.quarter).padStart(2, "0") };
      let rows = 0;
      for (const page of ["t164sb03", "t164sb05"]) {
        const got = parseStatement(await post(page, form), code);
        saveStatements(got);
        rows += got.length;
        await sleep(MOPS_DELAY_MS);
        if (!got.length) break; // 金融業等不提供這種格式
      }
      getDb().prepare(`INSERT OR REPLACE INTO fin_detail_log (code, year, quarter, rows) VALUES (?, ?, ?, ?)`).run(code, q.year, q.quarter, rows);
    }
  };
  const p = (g.__stmtQueue ?? Promise.resolve()).catch(() => {}).then(run);
  g.__stmtQueue = p.catch(() => {});
  return p;
}
