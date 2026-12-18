/**
 * 自選股獲利警示
 * 依月營收、單季 EPS、利潤率、業外損益的變化產生警示，結果寫入 alert_events（記錄首次出現時間）。
 * 所有比較都用「去年同期」避免季節性誤判；季減只列為提示。
 */
import { getDb } from "@/lib/data/db";
import { flaggedTheses } from "@/lib/ai/theses";
import { getCompany, getLatestQuote, getQuarterly, getRevenue, type QuarterPoint, type RevenuePoint } from "@/lib/data/queries";

export type Severity = "high" | "mid" | "info";
export type Category = "revenue" | "eps" | "margin" | "nonop" | "thesis";

export const CATEGORY_LABEL: Record<Category, string> = {
  revenue: "月營收",
  eps: "EPS",
  margin: "利潤率",
  nonop: "業外",
  thesis: "假說追蹤",
};
export const SEVERITY_LABEL: Record<Severity, string> = { high: "警示", mid: "注意", info: "提示" };
const RANK: Record<Severity, number> = { high: 3, mid: 2, info: 1 };

export interface Alert {
  code: string;
  rule: string;
  category: Category;
  severity: Severity;
  title: string;
  detail: string;
  period: string;
  /** 列表上顯示的關鍵數字，例如 −36.5% */
  short?: string;
  firstSeen?: string;
  isNew?: boolean;
}

export type CellStatus = "ok" | "mid" | "high" | "na";
export interface Cell {
  value: number | null;
  text: string;
  status: CellStatus;
  hint: string;
}

export interface StockHealth {
  code: string;
  name: string;
  close: number | null;
  change: number | null;
  level: Severity | "ok";
  alerts: Alert[];
  revPeriod: string | null;
  qPeriod: string | null;
  cells: Record<"revYoy" | "rev3m" | "epsYoy" | "epsYtd" | "gmChg" | "nonop", Cell>;
  yoyTrend: { label: string; short: string; yoy: number | null }[];
}

const yi = (thousand: number | null | undefined) => (thousand == null ? "—" : (thousand / 100_000).toFixed(2));
const pct = (v: number | null | undefined, d = 1) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(d)}%`);
/** 表格用：超過 ±999% 的極端值不顯示細節，避免干擾閱讀 */
const pctShort = (v: number | null | undefined) =>
  v == null ? "—" : v >= 1000 ? "> +999%" : v <= -1000 ? "< −999%" : `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
const pp = (v: number | null | undefined) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(1)} 個百分點`);
const growth = (cur: number | null | undefined, prev: number | null | undefined) =>
  cur == null || prev == null || prev === 0 ? null : ((cur - prev) / Math.abs(prev)) * 100;
const ym = (r: RevenuePoint) => `${r.year}/${String(r.month).padStart(2, "0")}`;

// ---------- 規則 ----------

function revenueAlerts(code: string, rev: RevenuePoint[]): { alerts: Alert[]; rev3m: number | null } {
  const out: Alert[] = [];
  const last = rev.at(-1);
  if (!last) return { alerts: out, rev3m: null };
  const period = ym(last);
  const add = (rule: string, severity: Severity, title: string, detail: string, short?: string) =>
    out.push({ code, rule, category: "revenue", severity, title, detail, period, short });

  if (last.yoy != null && last.yoy < 0) {
    add(
      "rev_yoy_neg",
      last.yoy <= -20 ? "high" : "mid",
      "月營收年減",
      `${period} 營收 ${yi(last.revenue)} 億，比去年同月 ${pct(last.yoy)}`,
      pct(last.yoy),
    );
  }

  // 近 3 個月合計 vs 去年同期
  const find = (y: number, m: number) => rev.find((r) => r.year === y && r.month === m);
  const last3 = rev.slice(-3);
  const prev3 = last3.map((r) => find(r.year - 1, r.month));
  let rev3m: number | null = null;
  if (last3.length === 3 && last3.every((r) => r.revenue != null) && prev3.every((r) => r?.revenue != null)) {
    const cur = last3.reduce((s, r) => s + r.revenue!, 0);
    const prv = prev3.reduce((s, r) => s + r!.revenue!, 0);
    rev3m = prv ? ((cur - prv) / prv) * 100 : null;
    if (rev3m != null && rev3m < 0) {
      add("rev_3m_neg", rev3m <= -15 ? "high" : "mid", "近 3 個月營收年減", `${ym(last3[0])}～${period} 合計比去年同期 ${pct(rev3m)}，不是單月波動`, pct(rev3m));
    }
  }

  // 年增率連續 3 個月下滑
  const y3 = rev.slice(-3).map((r) => r.yoy);
  if (y3.length === 3 && y3.every((v) => v != null) && y3[0]! > y3[1]! && y3[1]! > y3[2]! && y3[0]! - y3[2]! >= 10) {
    add("rev_yoy_slowing", "mid", "營收成長連續放緩", `年增率連續 3 個月下滑：${y3.map((v) => pct(v)).join(" → ")}`, `${pct(y3[0])} → ${pct(y3[2])}`);
  }

  // 創 12 個月新低
  const last12 = rev.slice(-12);
  if (last12.length === 12 && last.revenue != null && last12.every((r) => r.revenue != null)) {
    if (last.revenue <= Math.min(...last12.map((r) => r.revenue!))) {
      add("rev_12m_low", "mid", "月營收創 12 個月新低", `${period} 營收 ${yi(last.revenue)} 億，是近 12 個月最低`, `${yi(last.revenue)} 億`);
    }
  }

  if (last.cum_yoy != null && last.cum_yoy < 0) {
    add("rev_cum_neg", last.cum_yoy <= -15 ? "high" : "mid", "今年累計營收年減", `${last.year} 年累計到 ${last.month} 月，比去年同期 ${pct(last.cum_yoy)}`, pct(last.cum_yoy));
  }
  return { alerts: out, rev3m };
}

interface NonOpRow {
  year: number;
  quarter: number;
  operating_income: number | null;
  non_operating: number | null;
  pretax_income: number | null;
  net_income: number | null;
}

function earningsAlerts(code: string, qs: QuarterPoint[], nonop: NonOpRow[]) {
  const out: Alert[] = [];
  const withEps = qs.filter((q) => q.eps != null);
  const lq = withEps.at(-1);
  if (!lq) return { alerts: out, epsYoy: null, epsYtd: null, gmChg: null, nonopShare: null, lq: null };
  const find = (y: number, q: number) => qs.find((x) => x.year === y && x.quarter === q);
  const ly = find(lq.year - 1, lq.quarter);
  const pq = withEps.at(-2);
  const period = lq.label;
  const add = (rule: string, category: Category, severity: Severity, title: string, detail: string, short?: string) =>
    out.push({ code, rule, category, severity, title, detail, period, short });

  // EPS
  const epsYoy = growth(lq.eps, ly?.eps);
  if (lq.eps! < 0 && (ly?.eps == null || ly.eps >= 0)) {
    add("eps_turn_loss", "eps", "high", "單季轉為虧損", `${period} 單季 EPS ${lq.eps!.toFixed(2)} 元${ly?.eps != null ? `，去年同季 ${ly.eps.toFixed(2)} 元` : ""}`, `${lq.eps!.toFixed(2)} 元`);
  } else if (lq.eps! < 0 && ly?.eps != null && ly.eps < 0) {
    add(
      "eps_still_loss",
      "eps",
      lq.eps! < ly.eps ? "high" : "mid",
      lq.eps! < ly.eps ? "持續虧損且擴大" : "持續虧損（虧損縮小）",
      `${period} 單季 EPS ${lq.eps!.toFixed(2)} 元，去年同季 ${ly.eps.toFixed(2)} 元`,
      `${lq.eps!.toFixed(2)} 元`,
    );
  } else if (ly?.eps != null && ly.eps > 0 && epsYoy != null && epsYoy < -5) {
    add(
      "eps_yoy_drop",
      "eps",
      epsYoy <= -30 ? "high" : "mid",
      "單季 EPS 年減",
      `${period} 單季 EPS ${lq.eps!.toFixed(2)} 元，去年同季 ${ly.eps.toFixed(2)} 元（${pct(epsYoy)}）`,
      pct(epsYoy),
    );
  }
  if (pq?.eps != null && pq.eps > 0 && lq.eps! < pq.eps * 0.8) {
    add("eps_qoq_drop", "eps", "info", "單季 EPS 比上一季少兩成以上", `${pq.label} ${pq.eps.toFixed(2)} 元 → ${period} ${lq.eps!.toFixed(2)} 元；有些產業有淡旺季，請和去年同期一起看`);
  }
  const lyCum = ly?.eps_cum;
  const epsYtd = growth(lq.eps_cum, lyCum);
  if (epsYtd != null && epsYtd < -10) {
    add("eps_ytd_drop", "eps", epsYtd <= -30 ? "high" : "mid", "今年累計 EPS 年減", `${lq.year} 年前 ${lq.quarter} 季累計 ${lq.eps_cum!.toFixed(2)} 元，去年同期 ${lyCum!.toFixed(2)} 元（${pct(epsYtd)}）`, pct(epsYtd));
  }

  // 利潤率
  const gmChg = lq.gross_margin != null && ly?.gross_margin != null ? lq.gross_margin - ly.gross_margin : null;
  if (gmChg != null && gmChg <= -2) {
    add("gm_yoy_drop", "margin", gmChg <= -5 ? "high" : "mid", "毛利率下滑", `${period} 毛利率 ${lq.gross_margin!.toFixed(1)}%，去年同季 ${ly!.gross_margin!.toFixed(1)}%（${pp(gmChg)}）`, `${gmChg.toFixed(1)} 百分點`);
  }
  const omChg = lq.operating_margin != null && ly?.operating_margin != null ? lq.operating_margin - ly.operating_margin : null;
  if (omChg != null && omChg <= -3) {
    add("om_yoy_drop", "margin", omChg <= -6 ? "high" : "mid", "營業利益率下滑", `${period} 營益率 ${lq.operating_margin!.toFixed(1)}%，去年同季 ${ly!.operating_margin!.toFixed(1)}%（${pp(omChg)}）`, `${omChg.toFixed(1)} 百分點`);
  }
  const g3 = withEps.slice(-3).map((q) => q.gross_margin);
  if (g3.length === 3 && g3.every((v) => v != null) && g3[0]! > g3[1]! && g3[1]! > g3[2]! && !(gmChg != null && gmChg <= -2)) {
    add("gm_down_2q", "margin", "info", "毛利率連續兩季下滑", `${g3.map((v) => `${v!.toFixed(1)}%`).join(" → ")}`);
  }

  // 業外
  const nq = nonop.find((x) => x.year === lq.year && x.quarter === lq.quarter);
  const nly = nonop.find((x) => x.year === lq.year - 1 && x.quarter === lq.quarter);
  let nonopShare: number | null = null;
  if (nq) {
    const { operating_income: op, non_operating: no, pretax_income: pt, net_income: net } = nq;
    if (pt != null && pt > 0 && no != null) nonopShare = (no / pt) * 100;
    if (op != null && op < 0 && net != null && net > 0) {
      add("core_loss", "nonop", "high", "本業虧損、靠業外獲利", `${period} 營業利益 ${yi(op)} 億（虧損），稅後淨利 ${yi(net)} 億主要來自業外`);
    } else if (nonopShare != null && nonopShare > 50) {
      add("nonop_heavy", "nonop", "mid", "獲利過半來自業外", `${period} 業外損益佔稅前淨利 ${nonopShare.toFixed(0)}%，業外收益通常不持續`, `${nonopShare.toFixed(0)}%`);
    }
    if (no != null && no < 0 && op != null && op > 0 && Math.abs(no) > op * 0.3) {
      add("nonop_loss", "nonop", "mid", "業外虧損侵蝕獲利", `${period} 業外損失 ${yi(Math.abs(no))} 億，吃掉本業獲利的 ${((Math.abs(no) / op) * 100).toFixed(0)}%`);
    }
    // EPS 成長但本業衰退 → 成長來自業外
    if (nly?.operating_income != null && op != null && op < nly.operating_income && epsYoy != null && epsYoy > 0) {
      add("eps_up_core_down", "nonop", "mid", "EPS 成長但本業衰退", `${period} EPS 年增 ${pct(epsYoy)}，但營業利益比去年同季 ${pct(growth(op, nly.operating_income))}，成長主要來自業外`);
    }
  }
  return { alerts: out, epsYoy, epsYtd, gmChg, nonopShare, lq };
}

// ---------- 彙整 ----------

function cell(value: number | null, text: string, hint: string, bad: (v: number) => CellStatus): Cell {
  return { value, text, hint, status: value == null ? "na" : bad(value) };
}

export function stockHealth(code: string): StockHealth | null {
  const c = getCompany(code);
  if (!c) return null;
  const rev = getRevenue(code);
  const qs = getQuarterly(code);
  const nonop = getDb()
    .prepare(
      `SELECT year, quarter, operating_income, non_operating, pretax_income, net_income
       FROM v_financials_quarter WHERE code = ? ORDER BY year, quarter`,
    )
    .all(code) as NonOpRow[];
  const q = getLatestQuote(code);

  const r = revenueAlerts(code, rev);
  const e = earningsAlerts(code, qs, nonop);
  // AI 問答裡記下的原因：指標改善但股價沒反應 → 原本的解釋可能有問題
  const th: Alert[] = flaggedTheses(code).map((t) => ({
    code,
    rule: `thesis_${t.id}`,
    category: "thesis",
    severity: t.status === "broken" ? "high" : "info",
    title: t.status === "broken" ? `${t.driver}改善了，股價卻沒反彈` : `${t.driver}惡化，股價卻上漲`,
    detail: `AI 先前的解釋：「${t.statement}」 ${t.verdict ?? ""}`,
    period: t.last_period ?? t.baseline_period ?? "",
    short: t.status === "broken" ? "假說有問題" : "影響減弱",
  }));
  const alerts = [...r.alerts, ...e.alerts, ...th].sort((a, b) => RANK[b.severity] - RANK[a.severity]);
  const last = rev.at(-1);

  const level: StockHealth["level"] = alerts.some((a) => a.severity === "high")
    ? "high"
    : alerts.some((a) => a.severity === "mid")
      ? "mid"
      : alerts.length
        ? "info"
        : "ok";

  return {
    code,
    name: c.name,
    close: q?.close ?? null,
    change: q?.change ?? null,
    level,
    alerts,
    revPeriod: last ? ym(last) : null,
    qPeriod: e.lq?.label ?? null,
    cells: {
      revYoy: cell(last?.yoy ?? null, pctShort(last?.yoy), last ? `${ym(last)} 月營收年增率` : "", (v) => (v <= -20 ? "high" : v < 0 ? "mid" : "ok")),
      rev3m: cell(r.rev3m, pctShort(r.rev3m), "近 3 個月營收合計年增率", (v) => (v <= -15 ? "high" : v < 0 ? "mid" : "ok")),
      epsYoy: cell(
        e.lq?.eps != null && e.lq.eps < 0 ? e.lq.eps : e.epsYoy,
        e.lq?.eps != null && e.lq.eps < 0 ? `虧損 ${e.lq.eps.toFixed(2)} 元` : pctShort(e.epsYoy),
        e.lq ? `${e.lq.label} 單季 EPS ${e.lq.eps?.toFixed(2)} 元，對比去年同季` : "",
        (v) =>
          (e.lq?.eps ?? 0) < 0
            ? e.alerts.some((a) => a.severity === "high" && a.category === "eps" && a.rule !== "eps_ytd_drop")
              ? "high"
              : "mid"
            : v <= -30
              ? "high"
              : v < -5
                ? "mid"
                : "ok",
      ),
      epsYtd: cell(e.epsYtd, pctShort(e.epsYtd), "今年累計 EPS 年增率", (v) => (v <= -30 ? "high" : v < -10 ? "mid" : "ok")),
      gmChg: cell(e.gmChg, e.gmChg == null ? "—" : `${e.gmChg > 0 ? "+" : ""}${e.gmChg.toFixed(1)} 百分點`, "最新一季毛利率減去年同季", (v) =>
        v <= -5 ? "high" : v <= -2 ? "mid" : "ok",
      ),
      nonop: cell(e.nonopShare, e.nonopShare == null ? "—" : `${e.nonopShare.toFixed(0)}%`, "最新一季業外損益佔稅前淨利", (v) =>
        v > 50 ? "mid" : v < -30 ? "mid" : "ok",
      ),
    },
    yoyTrend: rev.slice(-12).map((x) => ({ label: ym(x), short: `${x.month}月`, yoy: x.yoy })),
  };
}

/** 讓觸發警示的指標格也標色，避免「有警示但指標看起來都正常」 */
const RULE_CELL: Record<string, keyof StockHealth["cells"]> = {
  rev_yoy_neg: "revYoy",
  rev_yoy_slowing: "revYoy",
  rev_12m_low: "revYoy",
  rev_3m_neg: "rev3m",
  rev_cum_neg: "rev3m",
  eps_turn_loss: "epsYoy",
  eps_still_loss: "epsYoy",
  eps_yoy_drop: "epsYoy",
  eps_ytd_drop: "epsYtd",
  gm_yoy_drop: "gmChg",
  core_loss: "nonop",
  nonop_heavy: "nonop",
  nonop_loss: "nonop",
  eps_up_core_down: "nonop",
};

function markCells(h: StockHealth): StockHealth {
  const order: Record<CellStatus, number> = { na: 0, ok: 0, mid: 1, high: 2 };
  const cells = { ...h.cells };
  for (const a of h.alerts) {
    const k = RULE_CELL[a.rule];
    if (!k || a.severity === "info") continue;
    if (order[a.severity] > order[cells[k].status]) cells[k] = { ...cells[k], status: a.severity };
  }
  return { ...h, cells };
}

/** 記錄警示，回傳帶有首次出現時間的版本 */
function persist(alerts: Alert[]): Alert[] {
  if (!alerts.length) return alerts;
  const db = getDb();
  const up = db.prepare(
    `INSERT INTO alert_events (code, rule, period, category, severity, title, detail)
     VALUES (@code, @rule, @period, @category, @severity, @title, @detail)
     ON CONFLICT(code, rule, period) DO UPDATE SET
       severity = excluded.severity, title = excluded.title, detail = excluded.detail,
       last_seen = datetime('now','localtime')`,
  );
  // 「新」= 7 天內才出現、而且不是第一次使用時一次產生的那批（否則第一次打開全部都是新的）
  const get = db.prepare(
    `SELECT first_seen,
            first_seen >= datetime('now','localtime','-7 days')
            AND first_seen > datetime((SELECT MIN(first_seen) FROM alert_events), '+1 day') AS is_new
     FROM alert_events WHERE code = ? AND rule = ? AND period = ?`,
  );
  db.transaction(() => {
    for (const a of alerts) up.run(a);
  })();
  return alerts.map((a) => {
    const r = get.get(a.code, a.rule, a.period) as { first_seen: string; is_new: number } | undefined;
    return { ...a, firstSeen: r?.first_seen, isNew: !!r?.is_new };
  });
}

export interface AlertBoard {
  stocks: StockHealth[];
  /** 全部以「檔數」計算，和導覽列的數字一致 */
  counts: { total: number; high: number; mid: number; ok: number; newAlerts: number };
}

export function getAlertBoard(): AlertBoard {
  const codes = (getDb().prepare(`SELECT code FROM holdings ORDER BY added_at, code`).all() as { code: string }[]).map((r) => r.code);
  const stocks = codes
    .map((c) => stockHealth(c))
    .filter((s): s is StockHealth => !!s)
    .map((s) => markCells({ ...s, alerts: persist(s.alerts) }));
  const order = { high: 3, mid: 2, info: 1, ok: 0 };
  stocks.sort((a, b) => order[b.level] - order[a.level] || b.alerts.length - a.alerts.length);
  const all = stocks.flatMap((s) => s.alerts);
  return {
    stocks,
    counts: {
      total: stocks.length,
      high: stocks.filter((s) => s.level === "high").length,
      mid: stocks.filter((s) => s.level === "mid").length,
      ok: stocks.filter((s) => s.level === "ok" || s.level === "info").length,
      newAlerts: all.filter((a) => a.isNew && a.severity !== "info").length,
    },
  };
}

/** 導覽列用：自選股中有「警示／注意」的檔數（不寫資料庫，輕量） */
export function alertBadgeCount(): number {
  const codes = (getDb().prepare(`SELECT code FROM holdings`).all() as { code: string }[]).map((r) => r.code);
  return codes.filter((c) => {
    const h = stockHealth(c);
    return h && (h.level === "high" || h.level === "mid");
  }).length;
}
