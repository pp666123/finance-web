/** 個股的現金流量、週轉天數與財務結構（由 fin_statement 和 financials 換算） */
import { getDb } from "@/lib/data/db";
import { isFinancial, missingDetail } from "@/lib/data/crawler/statements";

interface Raw {
  year: number;
  quarter: number;
  revenue: number | null;
  cost: number | null;
  net_income: number | null;
  net_income_parent: number | null;
  cfo: number | null;
  cfi: number | null;
  cff: number | null;
  capex: number | null;
  depreciation: number | null;
  cash: number | null;
  current_assets: number | null;
  assets: number | null;
  current_liab: number | null;
  liab: number | null;
  equity: number | null;
  equity_parent: number | null;
  bvps: number | null;
  receivables: number | null;
  inventory: number | null;
  prepaid: number | null;
  payables: number | null;
}

export interface StatementPoint {
  label: string;
  idx: number;
  /** 以下金額都是單季，千元 */
  net_income: number | null;
  cfo: number | null;
  cfi: number | null;
  cff: number | null;
  capex: number | null; // 正數 = 支出
  fcf: number | null; // 營業現金流 − 資本支出
  inventory: number | null; // 季底，千元
  receivables: number | null;
  cash: number | null;
  dio: number | null; // 存貨周轉天數
  dso: number | null; // 應收帳款收現天數
  dpo: number | null; // 應付帳款付款天數
  ccc: number | null; // 現金循環天數
  current_ratio: number | null; // %
  quick_ratio: number | null;
  debt_ratio: number | null;
  bvps: number | null;
}

export interface StatementView {
  points: StatementPoint[]; // 舊到新
  /** 近四季 */
  ttm: { label: string; cfo: number | null; fcf: number | null; capex: number | null; net_income: number | null; cash_quality: number | null; roe: number | null } | null;
  pbr: number | null;
  notes: { tone: "warn" | "good"; text: string }[];
  /** 金融業：營業現金流包含存放款變動，不能拿來和獲利比 */
  financial: boolean;
  /** 還缺幾季明細（要連網抓） */
  missing: number;
}

const DAYS = [90, 91, 92, 92];
const ratio = (a: number | null | undefined, b: number | null | undefined, k = 100) => (a == null || b == null || b === 0 ? null : (a / b) * k);
const sumAll = (xs: (number | null)[]) => (xs.length && xs.every((x): x is number => x != null) ? xs.reduce((s, x) => s + x, 0) : null);

export function computePoints(raw: Raw[]): StatementPoint[] {
  const at = new Map(raw.map((r) => [r.year * 4 + r.quarter, r]));
  return raw.map((r) => {
    const idx = r.year * 4 + r.quarter;
    const prev = at.get(idx - 1);
    // 累計 → 單季
    const single = (k: "revenue" | "cost" | "net_income" | "cfo" | "cfi" | "cff" | "capex") => {
      if (r[k] == null) return null;
      if (r.quarter === 1) return r[k];
      return prev?.[k] == null ? null : r[k] - prev[k];
    };
    const revenue = single("revenue");
    const cost = single("cost");
    const cfo = single("cfo");
    const paid = single("capex"); // 報表上是負數
    const capex = paid == null ? null : -paid;
    // 平均餘額 ÷ 當季金額 × 當季天數；沒有上一季就用季底餘額
    const days = (k: "inventory" | "receivables" | "payables", flow: number | null) => {
      if (r[k] == null || flow == null || flow <= 0) return null;
      const avg = prev?.[k] == null ? r[k] : (r[k] + prev[k]) / 2;
      return (avg / flow) * DAYS[r.quarter - 1];
    };
    const dio = days("inventory", cost);
    const dso = days("receivables", revenue);
    const dpo = days("payables", cost);
    return {
      label: `${r.year}Q${r.quarter}`,
      idx,
      net_income: single("net_income"),
      cfo,
      cfi: single("cfi"),
      cff: single("cff"),
      capex,
      fcf: cfo == null || capex == null ? null : cfo - capex,
      inventory: r.inventory,
      receivables: r.receivables,
      cash: r.cash,
      dio,
      dso,
      dpo,
      ccc: dio == null || dso == null || dpo == null ? null : dio + dso - dpo,
      current_ratio: ratio(r.current_assets, r.current_liab),
      quick_ratio: r.current_assets == null || r.inventory == null ? null : ratio(r.current_assets - r.inventory - (r.prepaid ?? 0), r.current_liab),
      debt_ratio: ratio(r.liab, r.assets),
      bvps: r.bvps,
    };
  });
}

/** 用固定規則挑出值得留意的地方，只陳述數字 */
export function readNotes(points: StatementPoint[], ttm: StatementView["ttm"]): StatementView["notes"] {
  const out: StatementView["notes"] = [];
  const last = points.at(-1);
  if (!last) return out;
  const ly = points.find((p) => p.idx === last.idx - 4);
  if (ttm?.cfo != null && ttm.net_income != null && ttm.net_income > 0) {
    if (ttm.cfo < 0) out.push({ tone: "warn", text: "近四季帳上有獲利，但營業現金流是負的，賺到的錢還沒有收進來。" });
    else if (ttm.cash_quality != null && ttm.cash_quality < 60) out.push({ tone: "warn", text: `近四季營業現金流只有稅後淨利的 ${ttm.cash_quality.toFixed(0)}%，要留意是不是卡在存貨或應收帳款。` });
    else if (ttm.cash_quality != null && ttm.cash_quality >= 100) out.push({ tone: "good", text: `近四季營業現金流是稅後淨利的 ${ttm.cash_quality.toFixed(0)}%，獲利有實際收到現金。` });
  }
  if (ttm?.fcf != null && ttm.cfo != null && ttm.fcf < 0 && ttm.cfo > 0) out.push({ tone: "warn", text: "近四季資本支出大於營業現金流，自由現金流是負的，擴產或投資期常見，要看資金從哪裡來。" });
  if (last.dio != null && ly?.dio != null && ly.dio >= 10) {
    const g = (last.dio / ly.dio - 1) * 100;
    if (g >= 20) out.push({ tone: "warn", text: `存貨周轉天數 ${last.dio.toFixed(0)} 天，比去年同季的 ${ly.dio.toFixed(0)} 天多 ${g.toFixed(0)}%，可能是賣得比較慢，也可能是提前備貨，可以對照營收有沒有跟上。` });
    else if (g <= -20) out.push({ tone: "good", text: `存貨周轉天數 ${last.dio.toFixed(0)} 天，比去年同季的 ${ly.dio.toFixed(0)} 天少 ${Math.abs(g).toFixed(0)}%。` });
  }
  if (last.dso != null && ly?.dso != null && ly.dso >= 10 && last.dso / ly.dso >= 1.2)
    out.push({ tone: "warn", text: `應收帳款收現天數 ${last.dso.toFixed(0)} 天，比去年同季的 ${ly.dso.toFixed(0)} 天長，收款變慢。` });
  if (last.current_ratio != null && last.current_ratio < 100) out.push({ tone: "warn", text: `流動比率 ${last.current_ratio.toFixed(0)}%，一年內要還的錢比手上的流動資產多。` });
  return out;
}

export function getStatements(code: string, price: number | null): StatementView {
  const raw = getDb()
    .prepare(
      `SELECT f.year, f.quarter, f.revenue, f.cost, f.net_income, f.net_income_parent,
              s.cfo, s.cfi, s.cff, s.capex, s.depreciation, s.cash, s.current_assets, s.assets, s.current_liab, s.liab,
              s.equity, COALESCE(s.equity_parent, s.equity) AS equity_parent, s.bvps, s.receivables, s.inventory, s.prepaid, s.payables
       FROM financials f LEFT JOIN fin_statement s ON s.code = f.code AND s.year = f.year AND s.quarter = f.quarter
       WHERE f.code = ? ORDER BY f.year, f.quarter`,
    )
    .all(code) as Raw[];
  const financial = isFinancial(code);
  const all = computePoints(raw);
  const points = all.filter((p) => p.cfo != null || p.current_ratio != null || p.debt_ratio != null || p.inventory != null);
  const l4 = all.slice(-4);
  let ttm: StatementView["ttm"] = null;
  if (l4.length === 4 && l4[3].idx - l4[0].idx === 3 && points.length) {
    const cfo = sumAll(l4.map((p) => p.cfo));
    const ni = sumAll(l4.map((p) => p.net_income));
    // ROE = 近四季歸屬母公司淨利 ÷ 期初期末平均的母公司權益
    const last = raw.at(-1)!;
    const yearAgo = raw.find((r) => r.year === last.year - 1 && r.quarter === last.quarter);
    const lyFull = raw.find((r) => r.year === last.year - 1 && r.quarter === 4);
    const parent =
      last.quarter === 4
        ? last.net_income_parent
        : last.net_income_parent != null && lyFull?.net_income_parent != null && yearAgo?.net_income_parent != null
          ? last.net_income_parent + lyFull.net_income_parent - yearAgo.net_income_parent
          : null;
    const eq = last.equity_parent == null ? null : yearAgo?.equity_parent == null ? last.equity_parent : (last.equity_parent + yearAgo.equity_parent) / 2;
    ttm = {
      label: `${l4[0].label} ~ ${l4[3].label}`,
      cfo,
      fcf: sumAll(l4.map((p) => p.fcf)),
      capex: sumAll(l4.map((p) => p.capex)),
      net_income: ni,
      cash_quality: !financial && ni != null && ni > 0 ? ratio(cfo, ni) : null,
      roe: eq != null && eq > 0 ? ratio(parent, eq) : null,
    };
  }
  const bvps = [...points].reverse().find((p) => p.bvps != null)?.bvps ?? null;
  return { points, ttm, pbr: price != null && bvps != null && bvps > 0 ? price / bvps : null, notes: financial ? [] : readNotes(points, ttm), financial, missing: missingDetail(code).length };
}
