/**
 * 個股專屬策略：把「這檔的買點規則」和「這檔的賣點規則」組成一套實際進出的策略並回測
 *
 * 規則：
 *   - 空手時買點亮燈 → 隔天收盤買進（法人資料收盤後才公布，不偷看）
 *   - 持有時：任一個賣點規則亮燈、跌破停損、從持有期間最高點回落超過移動停損、達到停利、
 *     或持有滿 N 個交易日 → 隔天收盤賣出
 *   - 每次賣出扣來回成本 0.585%（手續費 ×2 ＋ 證交稅）；一次只持有一筆，全部資金進出
 * 和「一直持有」與 0050 比較，並分前半段、後半段看，避免只是某段行情剛好好。
 * 每檔的買點、賣點、停損、停利、移動停損、持有天數都可以不同，選擇存在 app_meta（plan:代號）。
 *
 * optimizePlan：把買點規則 × 賣點組合 × 出場參數一起搜尋，找出這檔「前後兩段都表現好」的整套策略，
 * 並另外做「只用前半段挑、看後半段」的檢查，告訴使用者結果有多可信。
 */
import { getDb } from "@/lib/data/db";
import { buyRulePoints, optimizeBuy, type RankedBuy } from "@/lib/signals/buyRules";
import { optimizeSell, sellRulePoints, type RankedRule } from "@/lib/signals/sellRules";

export const PLAN_COST = 0.585; // %

export interface ExitOpts {
  stop: number; // 停損 %（跌破買價幾 % 出場）；0 = 不設
  maxHold: number; // 最多持有幾個交易日；0 = 不限
  takeProfit: number; // 停利 %（比買價漲幾 % 出場）；0 = 不設
  trail: number; // 移動停損 %（從持有期間最高收盤回落幾 % 出場）；0 = 不設
}

export interface PlanOpts extends ExitOpts {
  buyId: string | null;
}

export const DEFAULT_PLAN: ExitOpts = { stop: 10, maxHold: 60, takeProfit: 0, trail: 0 };

export type ExitReason = "sell" | "stop" | "trail" | "tp" | "time" | "open";

export interface PlanTrade {
  signal: string; // 買點亮燈日
  entryDate: string;
  entry: number;
  exitSignal: string | null; // 出場訊號日（持有中為 null）
  exitDate: string | null;
  exit: number | null;
  ret: number | null; // 扣成本 %
  days: number;
  reason: ExitReason;
  sellRule: string | null; // 哪個賣點規則觸發
}

export interface PlanSide {
  ret: number | null; // 策略累積報酬 %
  hold: number | null; // 同期間一直持有 %
}

export interface StockPlan {
  code: string;
  buy: { id: string; short: string; label: string } | null;
  sells: { id: string; short: string; label: string }[];
  opts: ExitOpts;
  from: string;
  to: string;
  mid: string;
  trades: PlanTrade[];
  stats: {
    n: number;
    winRate: number | null;
    avg: number | null;
    total: number | null;
    hold: number | null;
    mkt: number | null;
    maxDD: number | null;
    holdDD: number | null;
    exposure: number | null;
    avgDays: number | null;
    buyPos: number | null; // 買進點在前後 10 天的平均位置（0 = 最低）
    sellPos: number | null; // 賣出點的平均位置（100 = 最高）
  };
  halves: { first: PlanSide; second: PlanSide };
  equity: { date: string; plan: number | null; hold: number | null; mkt: number | null }[];
  now: {
    holding: boolean;
    entryDate: string | null;
    entry: number | null;
    unrealized: number | null;
    days: number | null;
    buySignal: string | null;
    sellSignal: string | null;
    text: string;
  };
}

const ruleInfo = (r: { rule: { id: string; short: string; label: string } }) => ({ id: r.rule.id, short: r.rule.short, label: r.rule.label });
const clamp = (v: unknown, lo: number, hi: number, d: number) => (Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : d);

export function normalizeExits(v: Partial<ExitOpts> | null | undefined): ExitOpts {
  return {
    stop: clamp(v?.stop, 0, 50, DEFAULT_PLAN.stop),
    maxHold: Math.round(clamp(v?.maxHold, 0, 250, DEFAULT_PLAN.maxHold)),
    takeProfit: clamp(v?.takeProfit, 0, 200, DEFAULT_PLAN.takeProfit),
    trail: clamp(v?.trail, 0, 50, DEFAULT_PLAN.trail),
  };
}

export function getPlanOpts(code: string): PlanOpts | null {
  const r = getDb().prepare(`SELECT value FROM app_meta WHERE key = ?`).get(`plan:${code}`) as { value: string } | undefined;
  if (!r) return null;
  try {
    const v = JSON.parse(r.value) as Partial<PlanOpts>;
    return { buyId: typeof v.buyId === "string" && v.buyId ? v.buyId : null, ...normalizeExits(v) };
  } catch {
    return null;
  }
}

export function setPlanOpts(code: string, o: PlanOpts) {
  getDb()
    .prepare(`INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(`plan:${code}`, JSON.stringify(o));
}

// ---------- 這檔選的賣點規則（可多選），存在 app_meta（sell_pick:代號） ----------

const splitIds = (v: string | null | undefined) => (v ?? "").split(",").map((x) => x.trim()).filter(Boolean);

/** null = 沒選過（用最佳）；[] = 全部取消 */
export function getSellPick(code: string): string[] | null {
  const r = getDb().prepare(`SELECT value FROM app_meta WHERE key = ?`).get(`sell_pick:${code}`) as { value: string } | undefined;
  return r ? splitIds(r.value) : null;
}

export function setSellPick(code: string, ruleIds: string[]) {
  getDb()
    .prepare(`INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
    .run(`sell_pick:${code}`, ruleIds.join(","));
}

// ---------- 模擬核心（整套搜尋時會跑上萬次，所以資料先準備好） ----------

interface Prep {
  dates: string[];
  cl: number[];
  N: number;
  mid: number;
  idxOf: Map<string, number>;
  holdIdx: number[]; // 一直持有的淨值（排除分割造成的單日假跌幅）
  mktIdx: (number | null)[];
  /** 每天的收盤在前後 10 個交易日裡的位置（0 = 最低、100 = 最高）；只用來「評分」進出點，不當訊號 */
  pos: Float64Array;
}

function positions(cl: number[]) {
  const out = new Float64Array(cl.length);
  for (let i = 0; i < cl.length; i++) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let k = Math.max(0, i - 10); k <= Math.min(cl.length - 1, i + 10); k++) {
      lo = Math.min(lo, cl[k]);
      hi = Math.max(hi, cl[k]);
    }
    out[i] = hi === lo ? 50 : ((cl[i] - lo) / (hi - lo)) * 100;
  }
  return out;
}

// 單日漲跌超過 ±30% 一定是分割／減資等資料問題（台股漲跌幅限制 10%），那天不計
function chain(closes: (number | null)[]) {
  const out: (number | null)[] = [];
  let v = 1;
  let prev: number | null = null;
  for (const c of closes) {
    if (c == null) {
      out.push(prev == null ? null : v);
      continue;
    }
    if (prev != null) {
      const r = c / prev - 1;
      if (Math.abs(r) <= 0.3) v *= 1 + r;
    }
    prev = c;
    out.push(v);
  }
  return out;
}

function prepare(code: string): Prep | null {
  const db = getDb();
  const rows = db
    .prepare(`SELECT date, close FROM daily_quote WHERE code = ? AND close IS NOT NULL ORDER BY date`)
    .all(code) as { date: string; close: number }[];
  const N = rows.length;
  if (N < 60) return null;
  const mktMap = new Map(
    (db.prepare(`SELECT date, close FROM daily_quote WHERE code = '0050' AND close IS NOT NULL`).all() as { date: string; close: number }[]).map(
      (r) => [r.date, r.close],
    ),
  );
  const dates = rows.map((r) => r.date);
  return {
    dates,
    cl: rows.map((r) => r.close),
    N,
    mid: Math.floor(N / 2),
    idxOf: new Map(dates.map((d, i) => [d, i])),
    holdIdx: chain(rows.map((r) => r.close)) as number[],
    mktIdx: chain(dates.map((d) => mktMap.get(d) ?? null)),
    pos: positions(rows.map((r) => r.close)),
  };
}

interface SimOut {
  trades: { s: number; e: number; x: number | null; xs: number | null; ret: number; reason: ExitReason; rule: string | null }[];
  value: Float64Array; // 每日淨值
  inDays: number;
  pending: { signal: number; reason: ExitReason; rule: string | null } | null;
  pendingEntry: number | null; // 最後一天買點亮燈、明天才買
}

function simulate(p: Prep, buyAt: Set<number>, sellAt: Map<number, string>, o: ExitOpts): SimOut {
  const { cl, N } = p;
  const cost = PLAN_COST / 100;
  const value = new Float64Array(N);
  const trades: SimOut["trades"] = [];
  let cash = 1;
  let pos: { s: number; e: number; price: number; peak: number } | null = null;
  let pending: SimOut["pending"] = null;
  let inDays = 0;
  for (let t = 0; t < N; t++) {
    const px = cl[t];
    if (pos && pending && t > pos.e) {
      const ret = (px / pos.price) * (1 - cost) - 1;
      cash *= 1 + ret;
      trades.push({ s: pos.s, e: pos.e, x: t, xs: pending.signal, ret: ret * 100, reason: pending.reason, rule: pending.rule });
      pos = null;
      pending = null;
    }
    if (!pos) {
      if (buyAt.has(t) && t + 1 < N) pos = { s: t, e: t + 1, price: cl[t + 1], peak: cl[t + 1] };
    } else if (t >= pos.e && !pending) {
      if (px > pos.peak) pos.peak = px;
      const chg = (px / pos.price - 1) * 100;
      const held = t - pos.e;
      if (sellAt.has(t)) pending = { signal: t, reason: "sell", rule: sellAt.get(t)! };
      else if (o.stop > 0 && chg <= -o.stop) pending = { signal: t, reason: "stop", rule: null };
      else if (o.trail > 0 && (px / pos.peak - 1) * 100 <= -o.trail) pending = { signal: t, reason: "trail", rule: null };
      else if (o.takeProfit > 0 && chg >= o.takeProfit) pending = { signal: t, reason: "tp", rule: null };
      else if (o.maxHold > 0 && held >= o.maxHold) pending = { signal: t, reason: "time", rule: null };
    }
    const holding = pos && t >= pos.e;
    if (holding) inDays++;
    value[t] = holding ? cash * (px / pos!.price) : cash;
  }
  let pendingEntry: number | null = null;
  if (pos && pos.e <= N - 1) {
    trades.push({ s: pos.s, e: pos.e, x: null, xs: pending?.signal ?? null, ret: ((cl[N - 1] / pos.price) * (1 - cost) - 1) * 100, reason: "open", rule: pending?.rule ?? null });
  } else if (pos) pendingEntry = pos.s;
  return { trades, value, inDays, pending, pendingEntry };
}

const signalSets = (p: Prep, buy: RankedBuy | null, sells: RankedRule[]) => {
  const buyAt = new Set((buy?.points ?? []).map((x) => p.idxOf.get(x.date)).filter((x): x is number => x != null));
  const sellAt = new Map<number, string>();
  for (const s of sells)
    for (const x of s.points) {
      const i = p.idxOf.get(x.date);
      if (i != null && !sellAt.has(i)) sellAt.set(i, s.rule.short);
    }
  return { buyAt, sellAt };
};

/** 進出點位置：買進日在前後 10 天的平均位置（越低越好）、賣出日的平均位置（越高越好）；最近 10 天的交易不算（還看不到之後） */
function timing(p: Prep, trades: SimOut["trades"]) {
  const lim = p.N - 11;
  const b = trades.filter((t) => t.e <= lim).map((t) => p.pos[t.e]);
  const s = trades.filter((t) => t.x != null && t.x <= lim).map((t) => p.pos[t.x!]);
  const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  return { buyPos: avg(b), sellPos: avg(s) };
}

function maxDrawdown(v: ArrayLike<number>, a = 0, b = v.length - 1) {
  let peak = -Infinity;
  let worst = 0;
  for (let i = a; i <= b; i++) {
    peak = Math.max(peak, v[i]);
    worst = Math.min(worst, v[i] / peak - 1);
  }
  return worst * 100;
}

export function runStockPlan(code: string, buy: RankedBuy | null, sells: RankedRule[], opts: ExitOpts): StockPlan | null {
  const p = prepare(code);
  if (!p) return null;
  return planFromPrep(code, p, buy, sells, opts);
}

function planFromPrep(code: string, p: Prep, buy: RankedBuy | null, sells: RankedRule[], opts: ExitOpts): StockPlan {
  const { dates, cl, N, mid } = p;
  const { buyAt, sellAt } = signalSets(p, buy, sells);
  const sim = simulate(p, buyAt, sellAt, opts);
  const lastIdx = N - 1;
  const trades: PlanTrade[] = sim.trades.map((t) => ({
    signal: dates[t.s],
    entryDate: dates[t.e],
    entry: cl[t.e],
    exitSignal: t.xs == null ? null : dates[t.xs],
    exitDate: t.x == null ? null : dates[t.x],
    exit: t.x == null ? null : cl[t.x],
    ret: t.ret,
    days: (t.x ?? lastIdx) - t.e,
    reason: t.reason,
    sellRule: t.rule,
  }));
  const equity = dates.map((d, t) => ({
    date: d,
    plan: Math.round((sim.value[t] - 1) * 10000) / 100,
    hold: Math.round((p.holdIdx[t] - 1) * 10000) / 100,
    mkt: p.mktIdx[t] == null ? null : Math.round((p.mktIdx[t]! - 1) * 10000) / 100,
  }));
  const done = trades.filter((x) => x.reason !== "open" && x.ret != null);
  const g = (arr: ArrayLike<number | null>, a: number, b: number) => (arr[a] == null || arr[b] == null ? null : (arr[b]! / arr[a]! - 1) * 100);
  const side = (a: number, b: number): PlanSide => ({ ret: g(sim.value, a, b), hold: g(p.holdIdx, a, b) });
  const holdArr = Float64Array.from(p.holdIdx);

  const recent = (has: (t: number) => boolean) => {
    for (let t = lastIdx; t >= Math.max(0, lastIdx - 2); t--) if (has(t)) return dates[t];
    return null;
  };
  const buySignal = recent((t) => buyAt.has(t));
  const sellSignal = recent((t) => sellAt.has(t));
  const open = trades.find((t) => t.reason === "open") ?? null;
  const fmt = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
  const why: Record<ExitReason, string> = { sell: "賣點", stop: "停損", trail: "移動停損", tp: "停利", time: "持有到期", open: "" };
  let text: string;
  if (open) {
    text = `${open.entryDate} 以 ${open.entry} 買進，已 ${open.days} 個交易日，目前 ${fmt(open.ret!)}（扣成本）。`;
    if (sim.pending) text += ` ${dates[sim.pending.signal]} 出現出場訊號（${sim.pending.rule ?? why[sim.pending.reason]}），依策略明天收盤賣出。`;
  } else if (sim.pendingEntry != null) {
    text = `${dates[sim.pendingEntry]} 買點亮燈，依策略明天收盤買進。`;
  } else {
    text = buySignal ? `${buySignal} 有買點，但當時已持有或資料不足。` : "等待買點亮燈。";
  }

  return {
    code,
    buy: buy ? ruleInfo(buy) : null,
    sells: sells.map(ruleInfo),
    opts,
    from: dates[0],
    to: dates[lastIdx],
    mid: dates[mid],
    trades,
    stats: {
      n: done.length,
      winRate: done.length ? (done.filter((x) => (x.ret ?? 0) > 0).length / done.length) * 100 : null,
      avg: done.length ? done.reduce((s, x) => s + (x.ret ?? 0), 0) / done.length : null,
      total: equity[lastIdx].plan,
      hold: equity[lastIdx].hold,
      mkt: equity[lastIdx].mkt,
      maxDD: maxDrawdown(sim.value),
      holdDD: maxDrawdown(holdArr),
      exposure: (sim.inDays / N) * 100,
      avgDays: done.length ? done.reduce((s, x) => s + x.days, 0) / done.length : null,
      ...timing(p, sim.trades),
    },
    halves: { first: side(0, mid), second: side(mid, lastIdx) },
    equity,
    now: {
      holding: !!open,
      entryDate: open?.entryDate ?? null,
      entry: open?.entry ?? null,
      unrealized: open?.ret ?? null,
      days: open?.days ?? null,
      buySignal,
      sellSignal,
      text,
    },
  };
}

/** 依存好的選擇（或最佳規則）組出這檔的策略 */
export function buildStockPlan(
  code: string,
  buyList: RankedBuy[],
  sellList: RankedRule[],
  sellIds: string[] | null,
  saved: PlanOpts | null,
) {
  const buyId = saved?.buyId ?? buyList[0]?.rule.id ?? null;
  const buy = buyId ? (buyList.find((x) => x.rule.id === buyId) ?? buyRulePoints(code, buyId)) : null;
  const ids = sellIds ?? (sellList[0] ? [sellList[0].rule.id] : []);
  const sells = ids.map((id) => sellList.find((x) => x.rule.id === id) ?? sellRulePoints(code, id)).filter((x): x is RankedRule => !!x);
  const p = prepare(code);
  if (!p) return { plan: null, buy, buyId, opts: { ...DEFAULT_PLAN, auto: false } };
  // 沒存過出場設定：用前半段挑這檔最合適的停損／持有天數（後半段當驗證，畫面會分開顯示）
  let opts: ExitOpts = saved ? normalizeExits(saved) : { ...DEFAULT_PLAN };
  let auto = false;
  if (!saved && buy) {
    const { buyAt, sellAt } = signalSets(p, buy, sells);
    let bestScore = -Infinity;
    for (const stop of [0, 8, 12, 15])
      for (const maxHold of [20, 40, 60, 120]) {
        const o = { ...DEFAULT_PLAN, stop, maxHold };
        const v = simulate(p, buyAt, sellAt, o).value;
        const sc = (v[p.mid] - 1) * 100;
        if (sc > bestScore + 0.5) {
          bestScore = sc;
          opts = o;
        }
      }
    auto = true;
  }
  return { plan: planFromPrep(code, p, buy, sells, opts), buy, buyId, opts: { ...opts, auto } };
}

// ---------- 整套策略搜尋 ----------

export interface PlanCandidate {
  buyId: string;
  buyShort: string;
  buyLabel: string;
  sellIds: string[];
  sellShorts: string[];
  opts: ExitOpts;
  first: { ret: number; hold: number; dd: number; n: number };
  second: { ret: number; hold: number; dd: number; n: number };
  total: number;
  hold: number;
  maxDD: number;
  trades: number;
  winRate: number | null;
  exposure: number;
  buyPos: number | null;
  sellPos: number | null;
  score: number;
}

export interface PlanSearch {
  code: string;
  tested: number;
  mid: string;
  /** 前後兩段都要表現好（以兩段中較差的那段計分），這是建議採用的組合 */
  best: PlanCandidate | null;
  /** 其他不同買點類型的好組合，方便比較 */
  runnersUp: PlanCandidate[];
  /** 可信度檢查：只看前半段挑出來的最佳組合，在後半段（沒拿來挑）的表現 */
  check: { pick: PlanCandidate; secondRet: number; secondHold: number } | null;
  current: PlanCandidate | null; // 目前使用中的組合（比較用）
  note: string;
}

const EXIT_GRID: ExitOpts[] = [];
for (const stop of [0, 6, 10])
  for (const trail of [0, 5, 8])
    for (const takeProfit of [0, 8, 15])
      for (const maxHold of [20, 40, 60, 120]) EXIT_GRID.push({ stop, trail, takeProfit, maxHold });

/**
 * 每一半段的分數：報酬 − 0.5 × 最大回檔（回檔是負數，所以回檔越大扣越多），
 * 再減去同期一直持有報酬的一半（行情本身漲就不算策略的功勞）。
 * 兩段都及格（分數 > 0）的組合才看兩段平均（再加上「買在低檔、賣在高檔」的進出點分數），有一段不及格的一律排在後面：
 * 只在某一段剛好好、另一段很差的組合不會被選中；完成的交易不到 10 筆時再按比例打折（次數太少容易是運氣）。
 */
function halfScore(ret: number, dd: number, hold: number) {
  return ret + 0.5 * dd - 0.5 * hold;
}

export function optimizePlan(code: string, current?: { buyId: string | null; sellIds: string[]; opts: ExitOpts } | null): PlanSearch | null {
  const p = prepare(code);
  if (!p) return null;
  const bo = optimizeBuy(code, undefined, { all: true });
  const so = optimizeSell(code, undefined, { all: true });
  if (!bo?.all?.length) return null;
  // 規則池：每一類取前半段最好的幾組（不讓同一類佔滿），訊號日期完全相同的規則只留一個
  const pool = <T extends { rule: { family: string }; points: { date: string }[] }>(list: T[], perFam: number, cap: number, extra: T[] = []) => {
    const seen = new Set<string>();
    const cnt = new Map<string, number>();
    const out: T[] = [];
    for (const r of [...extra, ...list]) {
      const sig = r.points.map((x) => x.date).join();
      if (!sig || seen.has(sig)) continue;
      const k = cnt.get(r.rule.family) ?? 0;
      if (k >= perFam && !extra.includes(r)) continue;
      seen.add(sig);
      cnt.set(r.rule.family, k + 1);
      out.push(r);
      if (out.length >= cap) break;
    }
    return out;
  };
  const buys = pool(bo.all, 3, 30, bo.all.filter((r) => r.validated).slice(0, 6));
  const sellPool = pool(so?.all ?? [], 2, 12);
  const sellSets: RankedRule[][] = [[], ...sellPool.map((s) => [s])];
  for (let i = 0; i < Math.min(5, sellPool.length); i++)
    for (let j = i + 1; j < Math.min(5, sellPool.length); j++) sellSets.push([sellPool[i], sellPool[j]]);

  const { N, mid } = p;
  const holdFirst = (p.holdIdx[mid] / p.holdIdx[0] - 1) * 100;
  const holdSecond = (p.holdIdx[N - 1] / p.holdIdx[mid] - 1) * 100;
  const holdTotal = (p.holdIdx[N - 1] / p.holdIdx[0] - 1) * 100;
  const cands: PlanCandidate[] = [];
  const evalOne = (buy: RankedBuy, sells: RankedRule[], o: ExitOpts): PlanCandidate => {
    const { buyAt, sellAt } = signalSets(p, buy, sells);
    const sim = simulate(p, buyAt, sellAt, o);
    const v = sim.value;
    const r1 = (v[mid] / v[0] - 1) * 100;
    const r2 = (v[N - 1] / v[mid] - 1) * 100;
    const d1 = maxDrawdown(v, 0, mid);
    const d2 = maxDrawdown(v, mid, N - 1);
    const done = sim.trades.filter((t) => t.reason !== "open");
    const n1 = sim.trades.filter((t) => t.e < mid).length;
    const n2 = sim.trades.length - n1;
    // 交易太少的那段不可信：只有 0～1 筆時給很低的分數
    const s1 = n1 >= 2 ? halfScore(r1, d1, holdFirst) : -1e3;
    const s2 = n2 >= 2 ? halfScore(r2, d2, holdSecond) : -1e3;
    const tm = timing(p, sim.trades);
    // 進出點加分：買在前後 10 天的低檔、賣在高檔（每差 6 個百分位 ±1 分，最多約 ±16 分）
    const bonus = ((50 - (tm.buyPos ?? 50)) + ((tm.sellPos ?? 50) - 50)) / 6;
    return {
      buyId: buy.rule.id,
      buyShort: buy.rule.short,
      buyLabel: buy.rule.label,
      sellIds: sells.map((s) => s.rule.id),
      sellShorts: sells.map((s) => s.rule.short),
      opts: o,
      first: { ret: r1, hold: holdFirst, dd: d1, n: n1 },
      second: { ret: r2, hold: holdSecond, dd: d2, n: n2 },
      total: (v[N - 1] - 1) * 100,
      hold: holdTotal,
      maxDD: maxDrawdown(v),
      trades: done.length,
      winRate: done.length ? (done.filter((t) => t.ret > 0).length / done.length) * 100 : null,
      exposure: (sim.inDays / N) * 100,
      buyPos: tm.buyPos,
      sellPos: tm.sellPos,
      // 交易越少越可能是運氣：不到 10 筆時分數按比例打折（只打折正分，負分不放大）
      score: (() => {
        // 兩段都及格（> 0）才看兩段平均；有一段不及格就用較差的那段（一定排在及格的後面）
        const m = s1 > 0 && s2 > 0 ? (s1 + s2) / 2 + bonus : Math.min(s1, s2);
        return m > 0 ? m * Math.min(1, done.length / 10) : m;
      })(),
    };
  };
  for (const b of buys) for (const ss of sellSets) for (const o of EXIT_GRID) cands.push(evalOne(b, ss, o));

  cands.sort((a, b) => b.score - a.score || b.total - a.total);
  const best = cands[0] ?? null;
  const runnersUp: PlanCandidate[] = [];
  const seenFam = new Set([best?.buyShort]);
  for (const c of cands) {
    if (runnersUp.length >= 4) break;
    if (seenFam.has(c.buyShort)) continue;
    seenFam.add(c.buyShort);
    runnersUp.push(c);
  }
  // 可信度檢查：只用前半段分數挑
  const byFirst = [...cands].filter((c) => c.first.n >= 2).sort(
    (a, b) => halfScore(b.first.ret, b.first.dd, holdFirst) - halfScore(a.first.ret, a.first.dd, holdFirst),
  )[0];
  const check = byFirst ? { pick: byFirst, secondRet: byFirst.second.ret, secondHold: holdSecond } : null;

  let cur: PlanCandidate | null = null;
  if (current?.buyId) {
    const b = bo.all.find((x) => x.rule.id === current.buyId) ?? buyRulePoints(code, current.buyId);
    const ss = current.sellIds.map((id) => so?.all?.find((x) => x.rule.id === id) ?? sellRulePoints(code, id)).filter((x): x is RankedRule => !!x);
    if (b) cur = evalOne(b, ss, current.opts);
  }

  const f = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
  let note: string;
  if (!best || best.score <= -1e3) note = "交易次數太少，找不到前後兩段都有交易的組合。";
  else if (check && check.secondRet < check.secondHold)
    note = `只用前半段挑出來的組合，到後半段是 ${f(check.secondRet)}（同期持有 ${f(check.secondHold)}），沒有贏過持有；建議組合是同時參考兩段挑的，實際效果可能比回測差，請保守看待。`;
  else if (check)
    note = `只用前半段挑出來的組合，到後半段是 ${f(check.secondRet)}，仍比同期持有（${f(check.secondHold)}）好，規則在沒看過的行情也有效，可信度較高。`;
  else note = "";

  return { code, tested: cands.length, mid: p.dates[mid], best, runnersUp, check, current: cur, note };
}
