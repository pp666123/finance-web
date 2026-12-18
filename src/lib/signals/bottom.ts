/**
 * 落底訊號：跌得夠深（以這檔自己的波動衡量）之後，出現 V 形反彈、但還沒漲回月線時亮燈
 *
 * 條件（同一天全部成立就亮燈；同一個低點只亮一次，之後 20 個交易日不重複）：
 *   1. 跌夠深：近 10 日的最低收盤，比之前 60 日最高收盤跌了 ≥ 這檔的落底門檻
 *      門檻 = 1.5 × D，D = 1.8 × 近 120 日日報酬標準差 × √20（D 限制在 8%～30%）
 *      → 低波動股（台泥）約 -19%，一般電子股約 -30%～-45%
 *   2. 止跌：最低點出現在 3～10 個交易日前（最近 3 天沒有再破底）
 *   3. V 形反彈：收盤比最低點反彈 ≥ 8%、站上 10 日均線，但還在 20 日均線之下（還沒漲完）
 *   加分（★）：最近 5 日三大法人合計買超（法人回補）
 *
 * 為什麼是這樣定義（全市場 1,237 檔、2024/4～2026/11 回測，訊號隔天收盤買進看 20 日後）：
 *   - 只要「跌深＋止跌」：平均 +1.6%、上漲 50%，跟隨便一天買差不多。
 *   - RSI 回升、底背離、量縮後放量這些常見的「確認」反而變差（等到確認時已經反彈完一段）。
 *   - 跌得比自己平常深 1.5 倍以上、反彈 ≥ 8% 又還沒回到月線：平均 +8.4%、上漲 78%；
 *     前後兩段分開看都有效（前段 +9.0%／84%，後段 +6.6%／61%，後段任何一天買進平均 +2.2%）。
 * 法人資料收盤後才公布，所以回測一律用「訊號隔天收盤」進場。報酬未扣成本。
 */
import { getDb } from "@/lib/data/db";

export interface BottomRow {
  date: string;
  close: number;
  vol: number; // 張
  inst: number | null; // 張
}

export interface BottomEvent {
  date: string; // 亮燈日
  close: number;
  lowDate: string; // 這波最低點
  low: number;
  high: number; // 之前 60 日最高收盤
  drawdown: number; // 最低點距之前高點 %（負數）
  rebound: number; // 收盤距最低點 %
  threshold: number; // 這檔的落底門檻 %（負數）
  instBuy: boolean; // 最近 5 日法人買超
  inst5: number | null; // 最近 5 日法人合計（張）
  ma20: number; // 亮燈日的 20 日均線（反彈目標參考）
  // 回測（訊號隔天收盤買進）
  entry: number | null;
  r10: number | null;
  r20: number | null;
  r40: number | null;
  low20: number | null; // 20 日內最大跌幅 %（相對進場價）
}

const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);

/** 這檔在第 t 天的落底門檻（%，正數） */
function thresholdAt(cl: number[], t: number) {
  const w: number[] = [];
  for (let k = Math.max(1, t - 119); k <= t; k++) w.push(cl[k] / cl[k - 1] - 1);
  const m = sum(w) / w.length;
  const sd = Math.sqrt(sum(w.map((x) => (x - m) ** 2)) / w.length);
  const D = Math.min(30, Math.max(8, 1.8 * sd * Math.sqrt(20) * 100));
  return 1.5 * D;
}

/** 單日漲跌超過 ±30% 一定是分割、減資等資料問題（台股漲跌幅限制 10%）：把之前的價格換算成同一個基準 */
function adjustSplits(rows: BottomRow[]): number[] {
  const cl = rows.map((r) => r.close);
  const out = [...cl];
  for (let t = cl.length - 1; t > 0; t--) {
    const r = cl[t] / cl[t - 1];
    if (r > 1.3 || r < 0.7) for (let k = 0; k < t; k++) out[k] *= r;
  }
  return out;
}

export function detectBottoms(rows: BottomRow[]): BottomEvent[] {
  const N = rows.length;
  if (N < 130) return [];
  const cl = adjustSplits(rows);
  const raw = rows.map((r) => r.close);
  const ma = (t: number, n: number) => (t >= n - 1 ? sum(cl.slice(t - n + 1, t + 1)) / n : null);
  const out: BottomEvent[] = [];
  let last = -999;
  let lastLow = -1;
  for (let t = 120; t < N; t++) {
    if (t - last < 20) continue;
    let li = t;
    for (let k = t - 10; k <= t; k++) if (cl[k] <= cl[li]) li = k;
    if (li === lastLow) continue; // 同一個低點只亮一次
    const ago = t - li;
    if (ago < 3) continue;
    const hi = Math.max(...cl.slice(Math.max(0, li - 60), li));
    const dd = (cl[li] / hi - 1) * 100;
    const T = thresholdAt(cl, li);
    if (dd > -T) continue;
    const reb = (cl[t] / cl[li] - 1) * 100;
    const m10 = ma(t, 10);
    const m20 = ma(t, 20);
    if (reb < 8 || m10 == null || m20 == null || cl[t] < m10 || cl[t] >= m20) continue;
    last = t;
    lastLow = li;
    const iw = rows.slice(t - 4, t + 1);
    const inst5 = iw.every((r) => r.inst != null) ? sum(iw.map((r) => r.inst!)) : null;
    const e = t + 1;
    const fwd = (h: number) => (e + h < N ? (cl[e + h] / cl[e] - 1) * 100 : null);
    // 顯示用的價格一律用原始收盤（和看盤軟體一致）；跌幅、反彈用分割調整後的價格算
    out.push({
      date: rows[t].date,
      close: raw[t],
      lowDate: rows[li].date,
      low: raw[li],
      high: Math.round(raw[li] * (hi / cl[li]) * 100) / 100,
      drawdown: Math.round(dd * 10) / 10,
      rebound: Math.round(reb * 10) / 10,
      threshold: -Math.round(T * 10) / 10,
      instBuy: inst5 != null && inst5 > 0,
      inst5: inst5 == null ? null : Math.round(inst5),
      ma20: Math.round(raw[t] * (m20 / cl[t]) * 100) / 100,
      entry: e < N ? raw[e] : null,
      r10: fwd(10),
      r20: fwd(20),
      r40: fwd(40),
      low20: e + 20 < N ? (Math.min(...cl.slice(e, e + 21)) / cl[e] - 1) * 100 : null,
    });
  }
  return out;
}

const LOAD = `SELECT q.date, q.close, COALESCE(q.volume, 0) / 1000.0 AS vol, i.total_net / 1000.0 AS inst
  FROM daily_quote q LEFT JOIN institutional i ON i.code = q.code AND i.date = q.date
  WHERE q.code = ? AND q.close IS NOT NULL ORDER BY q.date`;

export function loadBottomRows(code: string): BottomRow[] {
  return getDb().prepare(LOAD).all(code) as BottomRow[];
}

export interface BottomStats {
  n: number;
  up20: number | null; // 20 日後上漲比例 %
  avg20: number | null;
  avg40: number | null;
  base20: number | null; // 同期間任何一天買進 20 日後的平均
  worst20: number | null; // 20 日內平均最大跌幅
}

export function bottomStats(events: BottomEvent[], rows: BottomRow[]): BottomStats {
  const v = events.map((e) => e.r20).filter((x): x is number => x != null);
  const v40 = events.map((e) => e.r40).filter((x): x is number => x != null);
  const lw = events.map((e) => e.low20).filter((x): x is number => x != null);
  const cl = adjustSplits(rows);
  const base: number[] = [];
  for (let t = 120; t + 21 < cl.length; t++) base.push((cl[t + 21] / cl[t + 1] - 1) * 100);
  const avg = (a: number[]) => (a.length ? sum(a) / a.length : null);
  return {
    n: events.length,
    up20: v.length ? (v.filter((x) => x > 0).length / v.length) * 100 : null,
    avg20: avg(v),
    avg40: avg(v40),
    base20: avg(base),
    worst20: avg(lw),
  };
}

/** 全市場回測結果（寫在說明裡，給個股結果一個比較基準；資料變了才重算，存在 app_meta） */
export interface MarketBottomStats extends BottomStats {
  stocks: number;
  from: string;
  to: string;
  instYes: { n: number; avg20: number | null; up20: number | null };
}

export interface StockBottom {
  code: string;
  events: BottomEvent[];
  stats: BottomStats;
  threshold: number; // 目前的落底門檻 %（負數）
  active: BottomEvent | null; // 最近 3 個交易日內亮燈
  /** 目前進度：三個條件各自成立了沒 */
  now: {
    date: string;
    drawdown: number; // 近 10 日低點距之前高點 %
    deep: boolean;
    lowDate: string;
    low: number;
    daysSinceLow: number;
    rebound: number;
    aboveMa10: boolean;
    belowMa20: boolean;
    text: string;
  };
}

export function analyzeBottom(code: string): StockBottom | null {
  const rows = loadBottomRows(code);
  const N = rows.length;
  if (N < 130) return null;
  const events = detectBottoms(rows);
  const recent = new Set(rows.slice(N - 3).map((r) => r.date));
  const active = [...events].reverse().find((e) => recent.has(e.date)) ?? null;

  const cl = adjustSplits(rows);
  const t = N - 1;
  let li = t;
  for (let k = t - 10; k <= t; k++) if (cl[k] <= cl[li]) li = k;
  const hi = Math.max(...cl.slice(Math.max(0, li - 60), li));
  const dd = (cl[li] / hi - 1) * 100;
  const T = thresholdAt(cl, li);
  const reb = (cl[t] / cl[li] - 1) * 100;
  const ma = (n: number) => sum(cl.slice(t - n + 1, t + 1)) / n;
  const aboveMa10 = cl[t] >= ma(10);
  const belowMa20 = cl[t] < ma(20);
  const deep = dd <= -T;
  const f = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
  let text: string;
  if (active) text = `${active.date} 亮燈：從 ${active.lowDate} 的低點 ${active.low} 反彈 ${f(active.rebound)}${active.instBuy ? "，法人回補" : ""}。`;
  else if (!deep) text = `近期低點距之前高點 ${f(dd)}，還沒跌到這檔的落底門檻（${f(-T)}），不是落底階段。`;
  else if (t - li < 3) text = `已經跌夠深（${f(dd)}），但 ${rows[li].date} 還在破底，等止跌。`;
  else if (reb < 8) text = `已經跌夠深（${f(dd)}），${rows[li].date} 之後沒再破底，目前反彈 ${f(reb)}，等反彈到 +8%。`;
  else if (!belowMa20) text = `已經跌夠深並反彈 ${f(reb)}，但已經站回 20 日線，落底買點已過。`;
  else if (!aboveMa10) text = `已經跌夠深並反彈 ${f(reb)}，等站上 10 日線。`;
  else text = `條件接近成立（反彈 ${f(reb)}），同一個低點之前已經亮過燈。`;
  return {
    code,
    events,
    stats: bottomStats(events, rows),
    threshold: -Math.round(thresholdAt(cl, t) * 10) / 10,
    active,
    now: {
      date: rows[t].date,
      drawdown: Math.round(dd * 10) / 10,
      deep,
      lowDate: rows[li].date,
      low: rows[li].close,
      daysSinceLow: t - li,
      rebound: Math.round(reb * 10) / 10,
      aboveMa10,
      belowMa20,
      text,
    },
  };
}

/** 全市場最近 lookback 個交易日亮燈的股票（警示頁、LINE 用） */
export function scanBottomMarket(lookback = 3, only?: string[]): { code: string; event: BottomEvent }[] {
  const db = getDb();
  const dates = (db.prepare(`SELECT date FROM daily_quote WHERE code = '0050' AND close IS NOT NULL ORDER BY date DESC LIMIT ?`).all(lookback) as { date: string }[]).map((r) => r.date);
  const cutoff = dates.at(-1) ?? "9999";
  const codes = only?.length
    ? only
    : (db
        .prepare(`SELECT code FROM daily_quote WHERE date = ? AND close IS NOT NULL AND code <> '0050' AND volume >= 300000`)
        .all(dates[0] ?? "") as { code: string }[]).map((r) => r.code);
  const out: { code: string; event: BottomEvent }[] = [];
  for (const code of codes) {
    const ev = detectBottoms(loadBottomRows(code));
    const e = ev.at(-1);
    if (e && e.date >= cutoff) out.push({ code, event: e });
  }
  return out;
}

export function marketBottomStats(): MarketBottomStats {
  const db = getDb();
  const m = db.prepare(`SELECT MIN(date) a, MAX(date) b, COUNT(*) n FROM daily_quote`).get() as { a: string; b: string; n: number };
  const version = `v1|${m.a}|${m.b}|${m.n}`;
  const cached = db.prepare(`SELECT value FROM app_meta WHERE key = 'bottom_market'`).get() as { value: string } | undefined;
  if (cached) {
    const v = JSON.parse(cached.value) as MarketBottomStats & { version: string };
    if (v.version === version) return v;
  }
  const codes = (
    db.prepare(`SELECT code FROM daily_quote GROUP BY code HAVING COUNT(*) >= 300 AND AVG(volume) >= 300000`).all() as { code: string }[]
  )
    .map((r) => r.code)
    .filter((c) => c !== "0050");
  const all: BottomEvent[] = [];
  const base: number[] = [];
  for (const c of codes) {
    const rows = loadBottomRows(c);
    all.push(...detectBottoms(rows));
    const cl = adjustSplits(rows);
    for (let t = 120; t + 21 < cl.length; t += 3) base.push((cl[t + 21] / cl[t + 1] - 1) * 100);
  }
  const v = all.map((e) => e.r20).filter((x): x is number => x != null);
  const iy = all.filter((e) => e.instBuy && e.r20 != null);
  const avg = (a: number[]) => (a.length ? sum(a) / a.length : null);
  const res: MarketBottomStats & { version: string } = {
    version,
    stocks: codes.length,
    from: m.a,
    to: m.b,
    n: all.length,
    up20: v.length ? (v.filter((x) => x > 0).length / v.length) * 100 : null,
    avg20: avg(v),
    avg40: avg(all.map((e) => e.r40).filter((x): x is number => x != null)),
    base20: avg(base),
    worst20: avg(all.map((e) => e.low20).filter((x): x is number => x != null)),
    instYes: {
      n: iy.length,
      avg20: avg(iy.map((e) => e.r20!)),
      up20: iy.length ? (iy.filter((e) => e.r20! > 0).length / iy.length) * 100 : null,
    },
  };
  db.prepare(`INSERT INTO app_meta (key, value) VALUES ('bottom_market', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(
    JSON.stringify(res),
  );
  return res;
}

/** 全市場「最近 3 個交易日亮燈」清單，依最新交易日快取在 app_meta（同一天重複打開不用重算） */
export interface BottomListItem {
  code: string;
  name: string | null;
  industry: string | null;
  event: BottomEvent;
  held: boolean;
}

export function marketBottomList(force = false): { date: string; items: BottomListItem[]; cached: boolean } | null {
  const db = getDb();
  const latest = (db.prepare(`SELECT MAX(date) d FROM daily_quote WHERE code = '0050'`).get() as { d: string | null }).d;
  if (!latest) return null;
  const cached = db.prepare(`SELECT value FROM app_meta WHERE key = 'bottom_list'`).get() as { value: string } | undefined;
  const holdings = new Set((db.prepare(`SELECT code FROM holdings`).all() as { code: string }[]).map((r) => r.code));
  if (cached && !force) {
    const v = JSON.parse(cached.value) as { date: string; items: BottomListItem[] };
    if (v.date === latest) return { ...v, items: v.items.map((x) => ({ ...x, held: holdings.has(x.code) })), cached: true };
  }
  if (!force) return null; // 沒有今天的快取：交給使用者按「掃描」或每日排程
  const names = new Map(
    (db.prepare(`SELECT code, name, industry FROM companies`).all() as { code: string; name: string | null; industry: string | null }[]).map((r) => [
      r.code,
      r,
    ]),
  );
  const items = scanBottomMarket(3)
    .map(({ code, event }) => ({ code, name: names.get(code)?.name ?? null, industry: names.get(code)?.industry ?? null, event, held: holdings.has(code) }))
    .sort((a, b) => b.event.date.localeCompare(a.event.date) || Number(b.event.instBuy) - Number(a.event.instBuy) || a.event.drawdown - b.event.drawdown);
  db.prepare(`INSERT INTO app_meta (key, value) VALUES ('bottom_list', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(
    JSON.stringify({ date: latest, items }),
  );
  return { date: latest, items, cached: false };
}

/** 只讀快取，不在頁面載入時重算全市場（重算約 5 秒，交給每日排程） */
export function cachedMarketBottomStats(): MarketBottomStats | null {
  const r = getDb().prepare(`SELECT value FROM app_meta WHERE key = 'bottom_market'`).get() as { value: string } | undefined;
  try {
    return r ? (JSON.parse(r.value) as MarketBottomStats) : null;
  } catch {
    return null;
  }
}
