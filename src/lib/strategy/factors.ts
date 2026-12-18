/**
 * 因子表：每家公司一列，原始因子值 + 同產業百分位（0–100，越高越好）+ 五類分數 + 綜合分數
 * 由 v_valuation 等資料計算後存成 factors 表（衍生資料，可隨時重算）。
 * 資料有更新（crawl_log 有新的成功紀錄）時會自動重算。
 */
import { getDb } from "@/lib/data/db";

export type Group = "value" | "growth" | "quality" | "momentum" | "chips";

export const GROUP_LABEL: Record<Group, string> = {
  value: "價值",
  growth: "成長",
  quality: "品質",
  momentum: "動能",
  chips: "籌碼",
};

export interface FactorDef {
  key: string;
  label: string;
  group: Group;
  better: "high" | "low";
  desc: string;
  /** 只有正值才有意義（例如本益比），負值或 0 不納入排名 */
  positiveOnly?: boolean;
}

export const FACTORS: FactorDef[] = [
  { key: "pe", label: "本益比", group: "value", better: "low", positiveOnly: true, desc: "股價 ÷ 近四季 EPS，越低越便宜" },
  { key: "core_pe", label: "本業本益比", group: "value", better: "low", positiveOnly: true, desc: "股價 ÷ 本業 EPS，排除業外影響" },
  { key: "rev_yoy", label: "月營收年增", group: "growth", better: "high", desc: "最新月營收對比去年同月（%）" },
  { key: "rev_3m_yoy", label: "近 3 月營收年增", group: "growth", better: "high", desc: "近 3 個月合計對比去年同期（%），比單月穩定" },
  { key: "rev_cum_yoy", label: "累計營收年增", group: "growth", better: "high", desc: "今年累計營收對比去年同期（%）" },
  { key: "eps_ytd_growth", label: "累計 EPS 年增", group: "growth", better: "high", desc: "今年累計 EPS 對比去年同期（%）" },
  { key: "gross_margin", label: "近四季毛利率", group: "quality", better: "high", desc: "近四季營業毛利 ÷ 營收（%）" },
  { key: "operating_margin", label: "近四季營益率", group: "quality", better: "high", desc: "近四季營業利益 ÷ 營收（%）" },
  { key: "gm_change", label: "毛利率年變化", group: "quality", better: "high", desc: "最新一季毛利率減去年同季（百分點）" },
  { key: "non_op_abs", label: "業外依賴度", group: "quality", better: "low", desc: "業外損益佔稅前淨利的絕對值（%），越低代表獲利越靠本業" },
  { key: "ret_20d", label: "近 20 日漲跌", group: "momentum", better: "high", desc: "約一個月股價漲跌（%）" },
  { key: "ret_60d", label: "近 60 日漲跌", group: "momentum", better: "high", desc: "約一季股價漲跌（%）" },
  { key: "from_high_240d", label: "距一年高點", group: "momentum", better: "high", desc: "股價距一年最高收盤（%），越接近 0 越強勢" },
  { key: "foreign_20d_ratio", label: "外資 20 日買超比", group: "chips", better: "high", desc: "外資 20 日買賣超 ÷ 20 日總成交量（%），已依股本規模標準化" },
  { key: "trust_20d_ratio", label: "投信 20 日買超比", group: "chips", better: "high", desc: "投信 20 日買賣超 ÷ 20 日總成交量（%）" },
  { key: "inst_buy_days_10", label: "法人近 10 日買超天數", group: "chips", better: "high", desc: "三大法人合計買超的天數（0–10）" },
];

const GROUPS: Group[] = ["value", "growth", "quality", "momentum", "chips"];
const MIN_PEERS = 5; // 同業少於 5 家時改用全市場排名

type Row = Record<string, number | string | null> & { code: string; industry: string | null };

function loadRaw(): Row[] {
  const db = getDb();
  const base = db
    .prepare(
      `SELECT code, name, market, industry, close, pe, core_pe, rev_yoy, rev_cum_yoy, eps_ytd_growth,
              non_op_ratio, ret_20d, ret_60d, from_high_240d, foreign_20d, trust_20d, avg_volume_20d_lots,
              inst_buy_days_10, price_days
       FROM v_valuation`,
    )
    .all() as Row[];

  // 近 3 個月營收年增
  const rev3 = new Map(
    (
      db
        .prepare(
          `WITH last AS (SELECT code, MAX(year * 12 + month - 1) AS mi FROM monthly_revenue GROUP BY code),
           cur AS (
             SELECT m.code, SUM(m.revenue) AS cur, COUNT(*) AS n,
                    SUM(p.revenue) AS prev, COUNT(p.revenue) AS pn
             FROM monthly_revenue m JOIN last l ON l.code = m.code
             LEFT JOIN monthly_revenue p ON p.code = m.code AND p.year = m.year - 1 AND p.month = m.month
             WHERE m.year * 12 + m.month - 1 > l.mi - 3
             GROUP BY m.code
           )
           SELECT code, CASE WHEN n = 3 AND pn = 3 AND prev > 0 THEN (cur - prev) * 100.0 / prev END AS v FROM cur`,
        )
        .all() as { code: string; v: number | null }[]
    ).map((r) => [r.code, r.v]),
  );

  // 近四季毛利率、營益率；最新一季毛利率 vs 去年同季
  const margins = new Map(
    (
      db
        .prepare(
          `WITH r AS (
             SELECT code, year, quarter, revenue, gross_profit, operating_income,
                    ROW_NUMBER() OVER (PARTITION BY code ORDER BY year DESC, quarter DESC) AS rn
             FROM v_financials_quarter WHERE revenue IS NOT NULL
           ),
           t AS (
             SELECT code, SUM(revenue) rev, SUM(gross_profit) gp, SUM(operating_income) op, COUNT(*) n,
                    COUNT(gross_profit) ngp
             FROM r WHERE rn <= 4 GROUP BY code
           ),
           q AS (
             SELECT a.code, a.gross_profit * 100.0 / a.revenue - b.gross_profit * 100.0 / b.revenue AS gm_change
             FROM r a JOIN v_financials_quarter b ON b.code = a.code AND b.year = a.year - 1 AND b.quarter = a.quarter
             WHERE a.rn = 1 AND a.revenue > 0 AND b.revenue > 0 AND a.gross_profit IS NOT NULL AND b.gross_profit IS NOT NULL
           )
           SELECT t.code,
                  CASE WHEN t.n = 4 AND t.ngp = 4 AND t.rev > 0 THEN t.gp * 100.0 / t.rev END AS gross_margin,
                  CASE WHEN t.n = 4 AND t.rev > 0 THEN t.op * 100.0 / t.rev END AS operating_margin,
                  q.gm_change
           FROM t LEFT JOIN q ON q.code = t.code`,
        )
        .all() as { code: string; gross_margin: number | null; operating_margin: number | null; gm_change: number | null }[]
    ).map((r) => [r.code, r]),
  );

  for (const r of base) {
    r.rev_3m_yoy = rev3.get(r.code) ?? null;
    const m = margins.get(r.code);
    r.gross_margin = m?.gross_margin ?? null;
    r.operating_margin = m?.operating_margin ?? null;
    r.gm_change = m?.gm_change ?? null;
    r.non_op_abs = r.non_op_ratio == null ? null : Math.abs(Number(r.non_op_ratio));
    const vol20 = r.avg_volume_20d_lots == null ? null : Number(r.avg_volume_20d_lots) * 20;
    r.foreign_20d_ratio = vol20 && r.foreign_20d != null ? (Number(r.foreign_20d) / vol20) * 100 : null;
    r.trust_20d_ratio = vol20 && r.trust_20d != null ? (Number(r.trust_20d) / vol20) * 100 : null;
  }
  return base;
}

/** 百分位：同值取平均名次；只有一筆時給 50 */
function percentiles(items: { code: string; v: number }[]): Map<string, number> {
  const sorted = [...items].sort((a, b) => a.v - b.v);
  const out = new Map<string, number>();
  const n = sorted.length;
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && sorted[j + 1].v === sorted[i].v) j++;
    const pct = n === 1 ? 50 : (((i + j) / 2) / (n - 1)) * 100;
    for (let k = i; k <= j; k++) out.set(sorted[k].code, pct);
    i = j + 1;
  }
  return out;
}

const round1 = (v: number | null) => (v == null ? null : Math.round(v * 10) / 10);
const mean = (vals: (number | null)[]) => {
  const v = vals.filter((x): x is number => x != null);
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
};

export function refreshFactors(): number {
  const db = getDb();
  const rows = loadRaw();

  // 依產業分組
  const byInd = new Map<string, Row[]>();
  for (const r of rows) {
    const k = r.industry ?? "";
    byInd.set(k, [...(byInd.get(k) ?? []), r]);
  }

  const pr = new Map<string, Record<string, number | null>>(rows.map((r) => [r.code, {}]));
  for (const f of FACTORS) {
    const valid = (r: Row) => {
      const v = r[f.key];
      return v != null && Number.isFinite(Number(v)) && (!f.positiveOnly || Number(v) > 0);
    };
    const market = percentiles(rows.filter(valid).map((r) => ({ code: r.code, v: Number(r[f.key]) })));
    for (const [ind, members] of byInd) {
      const items = members.filter(valid).map((r) => ({ code: r.code, v: Number(r[f.key]) }));
      const usePeers = ind !== "" && items.length >= MIN_PEERS;
      const p = usePeers ? percentiles(items) : null;
      for (const r of members) {
        let v = valid(r) ? (p ? p.get(r.code)! : market.get(r.code)!) : null;
        if (v != null && f.better === "low") v = 100 - v;
        pr.get(r.code)![f.key] = round1(v);
      }
    }
  }

  const peerCount = new Map([...byInd].map(([k, v]) => [k, v.length]));
  const cols = [
    "code", "name", "market", "industry", "peer_count", "close",
    ...FACTORS.map((f) => f.key),
    ...FACTORS.map((f) => `pr_${f.key}`),
    ...GROUPS.map((g) => `score_${g}`),
    "score_total", "score_groups", "rank_in_industry", "rank_in_market",
  ];

  const records = rows.map((r) => {
    const p = pr.get(r.code)!;
    const rec: Record<string, number | string | null> = {
      code: r.code,
      name: r.name,
      market: r.market,
      industry: r.industry,
      peer_count: r.industry ? peerCount.get(r.industry) ?? null : null,
      close: r.close,
    };
    for (const f of FACTORS) {
      rec[f.key] = r[f.key] == null ? null : Math.round(Number(r[f.key]) * 100) / 100;
      rec[`pr_${f.key}`] = p[f.key];
    }
    const groupScores = GROUPS.map((g) => round1(mean(FACTORS.filter((f) => f.group === g).map((f) => p[f.key]))));
    GROUPS.forEach((g, i) => (rec[`score_${g}`] = groupScores[i]));
    const have = groupScores.filter((x) => x != null).length;
    rec.score_groups = have;
    // 至少要有 3 類分數才給綜合分數，避免資料太少的公司分數失真
    rec.score_total = have >= 3 ? round1(mean(groupScores)) : null;
    return rec;
  });

  // 名次
  const rankBy = (list: typeof records, key: string) => {
    const ranked = list.filter((x) => x.score_total != null).sort((a, b) => Number(b.score_total) - Number(a.score_total));
    ranked.forEach((x, i) => (x[key] = i + 1));
  };
  rankBy(records, "rank_in_market");
  const recByInd = new Map<string, typeof records>();
  for (const r of records) {
    const k = String(r.industry ?? "");
    recByInd.set(k, [...(recByInd.get(k) ?? []), r]);
  }
  for (const [, list] of recByInd) rankBy(list, "rank_in_industry");

  const colDefs = cols
    .map((c) => (c === "code" ? "code TEXT PRIMARY KEY" : ["name", "market", "industry"].includes(c) ? `${c} TEXT` : `${c} REAL`))
    .join(", ");

  db.transaction(() => {
    db.exec(`DROP TABLE IF EXISTS factors; CREATE TABLE factors (${colDefs})`);
    const stmt = db.prepare(`INSERT INTO factors (${cols.join(", ")}) VALUES (${cols.map((c) => `@${c}`).join(", ")})`);
    for (const rec of records) stmt.run(Object.fromEntries(cols.map((c) => [c, rec[c] ?? null])));
    db.prepare(
      `INSERT INTO app_meta (key, value) VALUES ('factors_updated_at', datetime('now','localtime'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run();
  })();
  return records.length;
}

/** 資料有更新（crawl_log 有比上次重算更新的成功紀錄）就重算；已有舊結果時在背景算，不讓頁面等 */
export function ensureFactorsFresh() {
  const db = getDb();
  const meta = db.prepare(`SELECT value FROM app_meta WHERE key = 'factors_updated_at'`).get() as
    | { value: string }
    | undefined;
  const exists = db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'factors'`).get();
  const lastCrawl = (
    db.prepare(`SELECT MAX(created_at) AS t FROM crawl_log WHERE status = 'ok' AND kind <> 'news'`).get() as {
      t: string | null;
    }
  ).t;
  // 第一次（還沒有 factors 表）只能當場算
  if (!exists || !meta) {
    refreshFactors();
    return;
  }
  if (!(lastCrawl && lastCrawl > meta.value)) return;
  // 資料有更新：先回舊的排名，背景重算；正在補抓資料時 crawl_log 一直更新，最多 5 分鐘重算一次
  const g = globalThis as { __factorsBusy?: boolean; __factorsAt?: number };
  if (g.__factorsBusy || Date.now() - (g.__factorsAt ?? 0) < 5 * 60_000) return;
  g.__factorsBusy = true;
  setTimeout(() => {
    try {
      refreshFactors();
    } catch (e) {
      console.error("重算因子失敗", e);
    } finally {
      g.__factorsBusy = false;
      g.__factorsAt = Date.now();
    }
  }, 200);
}

export interface FactorRow {
  code: string;
  name: string;
  industry: string | null;
  peer_count: number | null;
  close: number | null;
  score_total: number | null;
  score_value: number | null;
  score_growth: number | null;
  score_quality: number | null;
  score_momentum: number | null;
  score_chips: number | null;
  rank_in_industry: number | null;
  rank_in_market: number | null;
  [k: string]: number | string | null;
}

export function getFactor(code: string): FactorRow | undefined {
  ensureFactorsFresh();
  return getDb().prepare(`SELECT * FROM factors WHERE code = ?`).get(code) as FactorRow | undefined;
}

export function getFactorRanking(limit = 5000): FactorRow[] {
  ensureFactorsFresh();
  return getDb()
    .prepare(`SELECT * FROM factors WHERE score_total IS NOT NULL ORDER BY score_total DESC LIMIT ?`)
    .all(limit) as FactorRow[];
}

/** 給 AI 的因子說明 */
export function factorDictionary(): string {
  return FACTORS.map(
    (f) => `- ${f.key}（${f.label}，${GROUP_LABEL[f.group]}）：${f.desc}；pr_${f.key} 為同業百分位`,
  ).join("\n");
}
