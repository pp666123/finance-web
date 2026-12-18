/**
 * 季報（綜合損益表）爬蟲：營收、營業成本、營業毛利、營業利益、淨利、EPS
 * 主要來源：公開資訊觀測站 綜合損益表彙總表 t163sb04（POST，可查歷史各季）
 *   https://mopsov.twse.com.tw/mops/web/ajax_t163sb04
 * 備援（只有最新一季、一般業）：TWSE t187ap06_L_ci / TPEx mopsfin_t187ap06_O_ci
 *
 * 注意：彙總表的數字是「年初至該季的累計值」，單季值在查詢時用 本季累計 − 上季累計 算出。
 */
import * as cheerio from "cheerio";
import { clean, fetchJson, fetchText, parseNum } from "@/lib/data/crawler/http";
import type { FinancialRow, Market } from "@/lib/data/crawler/store";

const MOPS_HOSTS = ["https://mopsov.twse.com.tw", "https://mops.twse.com.tw"];

type Field = keyof Omit<FinancialRow, "year" | "quarter">;

/** 依表頭文字找欄位；不同產業（一般業、金融、保險、證券…）表頭不同 */
export function mapHeaders(headers: string[]): Partial<Record<Field, number>> {
  const h = headers.map(clean);
  const find = (pred: (s: string) => boolean) => {
    const i = h.findIndex(pred);
    return i >= 0 ? i : undefined;
  };
  const map: Partial<Record<Field, number>> = {
    code: find((s) => s === "公司代號"),
    name: find((s) => s === "公司名稱"),
    revenue:
      find((s) => s === "營業收入") ??
      find((s) => s === "收益合計" || s === "收入合計") ??
      find((s) => s === "淨收益" || s === "收益") ??
      find((s) => s.startsWith("營業收入")),
    cost: find((s) => s === "營業成本") ?? find((s) => s.startsWith("營業成本")),
    gross_profit:
      find((s) => s.startsWith("營業毛利") && s.includes("淨額")) ??
      find((s) => s.startsWith("營業毛利")),
    operating_income: find((s) => s.startsWith("營業利益")),
    non_operating: find((s) => s.startsWith("營業外收入及支出")),
    pretax_income:
      find((s) => s.startsWith("稅前淨利")) ??
      find((s) => s.startsWith("繼續營業單位稅前淨利")) ??
      find((s) => s.includes("稅前淨利") || s.includes("稅前損益")),
    net_income:
      find((s) => s === "本期淨利（淨損）" || s === "本期淨利(淨損)") ??
      find((s) => s.startsWith("本期淨利") || s.startsWith("本期稅後淨利")),
    net_income_parent: find((s) => s.includes("歸屬於母公司業主") && s.includes("淨利")),
    eps: find((s) => s.includes("基本每股盈餘")),
  };
  return map;
}

function rowFromCells(
  cells: string[],
  map: Partial<Record<Field, number>>,
  year: number,
  quarter: number,
): FinancialRow | null {
  if (map.code === undefined) return null;
  const code = clean(cells[map.code] ?? "");
  if (!/^\d{4,6}[A-Z]?$/.test(code)) return null;
  const n = (f: Field) => (map[f] === undefined ? null : parseNum(cells[map[f]!]));
  return {
    code,
    name: map.name !== undefined ? clean(cells[map.name] ?? code) : code,
    year,
    quarter,
    revenue: n("revenue"),
    cost: n("cost"),
    gross_profit: n("gross_profit"),
    operating_income: n("operating_income"),
    non_operating: n("non_operating"),
    pretax_income: n("pretax_income"),
    net_income: n("net_income"),
    net_income_parent: n("net_income_parent"),
    eps: n("eps"),
  };
}

export function parseIncomeHtml(html: string, year: number, quarter: number): FinancialRow[] {
  const $ = cheerio.load(html);
  const out = new Map<string, FinancialRow>();

  $("table").each((_, table) => {
    const $t = $(table);
    if ($t.find("table").length) return; // 只處理最內層表格
    const trs = $t.find("tr").toArray();
    const headerTr = trs.find((tr) => $(tr).children("th").length >= 3);
    if (!headerTr) return;
    const headers = $(headerTr)
      .children("th")
      .toArray()
      .map((th) => $(th).text());
    const map = mapHeaders(headers);
    if (map.code === undefined || map.eps === undefined) return;

    for (const tr of trs) {
      const tds = $(tr).children("td");
      if (tds.length < 3) continue;
      const cells = tds.toArray().map((td) => $(td).text());
      const row = rowFromCells(cells, map, year, quarter);
      if (row && !out.has(row.code)) out.set(row.code, row);
    }
  });
  return [...out.values()];
}

export async function crawlFinancialsQuarter(
  market: Market,
  year: number,
  quarter: number,
): Promise<FinancialRow[]> {
  const form = {
    encodeURIComponent: 1,
    step: 1,
    firstin: 1,
    off: 1,
    isQuery: "Y",
    TYPEK: market,
    year: year - 1911,
    season: String(quarter).padStart(2, "0"),
  };
  let lastErr: unknown;
  for (const host of MOPS_HOSTS) {
    try {
      const html = await fetchText(`${host}/mops/web/ajax_t163sb04`, {
        form,
        referer: `${host}/mops/web/t163sb04`,
      });
      return parseIncomeHtml(html, year, quarter);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

// ---------- OpenAPI 備援 ----------

const OPENAPI_INCOME: Record<Market, string> = {
  sii: "https://openapi.twse.com.tw/v1/opendata/t187ap06_L_ci",
  otc: "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap06_O_ci",
};

export async function crawlFinancialsOpenApi(market: Market): Promise<FinancialRow[]> {
  const data = await fetchJson<Record<string, unknown>[]>(OPENAPI_INCOME[market]);
  if (!data.length) return [];
  const keys = Object.keys(data[0]);
  const map = mapHeaders(keys);
  const yKey = keys.find((k) => clean(k) === "年度");
  const qKey = keys.find((k) => clean(k) === "季別");
  if (!yKey || !qKey) return [];
  const rows: FinancialRow[] = [];
  for (const o of data) {
    const cells = keys.map((k) => (o[k] == null ? "" : String(o[k])));
    const roc = Number(o[yKey]);
    const q = Number(o[qKey]);
    if (!roc || !q) continue;
    const row = rowFromCells(cells, map, roc + 1911, q);
    if (row) rows.push(row);
  }
  return rows;
}
