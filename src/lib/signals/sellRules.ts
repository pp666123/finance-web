/**
 * 個股賣點最佳化：只用這一檔自己的資料，找出「之後短線最常走弱」的賣點規則
 *
 * 候選規則（每一類都掃多組參數）：
 *   A 漲而法人賣：N 日漲幅 ≥ p，但 N 日三大法人合計賣超 ≥ k 倍日均量（價漲但法人在出貨）
 *   B 法人大買急漲：N 日漲幅 ≥ p，且 N 日法人買超 ≥ k 倍日均量（法人追高）
 *   C 乖離過大：收盤高於 20 日均線 ≥ b
 *   D 急漲：N 日漲幅 ≥ p
 *   E 高檔轉弱：前一天收盤高於 20 日均線 ≥ b，今天收黑（漲過頭後第一根下跌，抓波段高點）
 *   F 布林上軌：收盤高於 20 日均線 + k 倍標準差（依這檔自己的波動，低波動股也適用）
 *   G 區間高點：收盤接近或突破前 L 日最高收盤（箱型整理股的上緣）
 *   H RSI 過熱：14 日 RSI ≥ r
 * 評估：訊號隔天收盤當作賣出價，看之後 H（5 或 10）個交易日的報酬，越低代表賣得越對。
 * 防止過度配適：只用「前半段」資料挑參數，再看「後半段」是否仍比同期的一般日子差（驗證）。
 * 同一檔 10 個交易日內只算一次。報酬未扣成本。
 */
import { getDb } from "@/lib/data/db";

interface Row {
  date: string;
  close: number;
  vol: number;
  inst: number | null;
}

export interface SellRule {
  id: string;
  family: "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H";
  label: string; // 白話描述
  short: string; // 簡短標籤
  H: number; // 看幾日後
}

export interface RuleStats {
  n: number;
  avg: number | null; // H 日後平均報酬 %
  down: number | null; // 下跌比例 %
  base: number | null; // 同期間任何一天的平均 %
  excess: number | null; // avg - base
}

export interface SellPoint {
  date: string;
  close: number;
  refClose: number; // N 日前收盤（乖離規則用 20 日均線）
  rise: number; // %
  inst: number | null; // N 日法人合計（張）
  sellPrice: number | null; // 隔天收盤
  after: number | null; // H 日後收盤
  ret: number | null; // %
  low: number | null; // H 日內最低收盤相對賣出價 %
  high: number | null; // H 日內最高收盤相對賣出價 %
}

export interface RankedRule {
  rule: SellRule;
  train: RuleStats;
  test: RuleStats;
  all: RuleStats;
  validated: boolean; // 後半段也比一般日子差
  /** 前半段次數太少（< 3）沒辦法挑參數驗證，但整段期間明顯比一般日子差 */
  thinTrain: boolean;
  points: SellPoint[];
  avgLow: number | null;
  avgHigh: number | null;
}

export interface SellOptimization {
  code: string;
  from: string;
  to: string;
  mid: string;
  days: number;
  tested: number; // 試了幾組
  best: RankedRule | null;
  others: RankedRule[]; // 其他前幾名（不同類型）
  thin: RankedRule[]; // 前半段樣本不足、整段期間有效的規則
  baseline: { H: number; avg: number | null; down: number | null }[];
  avgVol: number | null; // 近 20 日均量（張），換算張數用
  active: SellPoint | null; // 最佳規則最近 5 日內亮燈
  note: string | null;
  /** 全部有足夠樣本的規則（依前半段排序）；只有 opts.all 時才回傳，給整套策略搜尋用 */
  all?: RankedRule[];
}

const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);
const pct = (v: number) => `${Math.round(v * 100)}%`;

/** 只算指定的一條規則（LINE 提醒用；不套樣本數門檻） */
export function sellRulePoints(code: string, ruleId: string): RankedRule | null {
  const o = optimizeSell(code, ruleId);
  return o?.best ?? null;
}

export function optimizeSell(code: string, onlyId?: string, opts: { all?: boolean } = {}): SellOptimization | null {
  const rows = getDb()
    .prepare(
      `SELECT q.date, q.close, COALESCE(q.volume, 0) / 1000.0 AS vol, i.total_net / 1000.0 AS inst
       FROM daily_quote q LEFT JOIN institutional i ON i.code = q.code AND i.date = q.date
       WHERE q.code = ? AND q.close IS NOT NULL ORDER BY q.date`,
    )
    .all(code) as Row[];
  const N = rows.length;
  if (N < 120) return null;
  const cl = rows.map((r) => r.close);
  const vol20 = rows.map((_, t) => (t >= 20 ? sum(rows.slice(t - 20, t).map((x) => x.vol)) / 20 : null));
  const ma20 = rows.map((_, t) => (t >= 19 ? sum(cl.slice(t - 19, t + 1)) / 20 : null));
  const instSum = (t: number, W: number) => {
    const w = rows.slice(t - W + 1, t + 1);
    return w.some((x) => x.inst == null) ? null : sum(w.map((x) => x.inst ?? 0));
  };
  const fwd = (t: number, H: number) => (t + 1 + H < N ? (cl[t + 1 + H] / cl[t + 1] - 1) * 100 : null);
  const midIdx = Math.floor(N / 2);
  const mid = rows[midIdx].date;
  // 依這檔自己的波動調整的指標：20 日標準差（布林通道）、RSI(14)、前 L 日高低點
  const sd20 = rows.map((_, t) => {
    if (t < 19) return null;
    const w = cl.slice(t - 19, t + 1);
    const m = sum(w) / 20;
    return Math.sqrt(sum(w.map((x) => (x - m) ** 2)) / 20);
  });
  const rsi = (() => {
    const out: (number | null)[] = new Array(N).fill(null);
    let g = 0;
    let l = 0;
    for (let t = 1; t < N; t++) {
      const d = cl[t] - cl[t - 1];
      if (t <= 14) {
        g += Math.max(d, 0) / 14;
        l += Math.max(-d, 0) / 14;
      } else {
        g = (g * 13 + Math.max(d, 0)) / 14;
        l = (l * 13 + Math.max(-d, 0)) / 14;
      }
      if (t >= 14) out[t] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
    }
    return out;
  })();
  const prevMax = (t: number, L: number) => (t >= L ? Math.max(...cl.slice(t - L, t)) : null);
  const prevMin = (t: number, L: number) => (t >= L ? Math.min(...cl.slice(t - L, t)) : null);


  // 基準：任何一天（前半／後半／全部）
  const baseOf = (H: number, from: number, to: number) => {
    const v: number[] = [];
    for (let t = Math.max(25, from); t < to; t++) {
      const r = fwd(t, H);
      if (r != null) v.push(r);
    }
    return { avg: v.length ? sum(v) / v.length : null, down: v.length ? (v.filter((x) => x < 0).length / v.length) * 100 : null };
  };
  const base = {
    5: { train: baseOf(5, 0, midIdx), test: baseOf(5, midIdx, N), all: baseOf(5, 0, N) },
    10: { train: baseOf(10, 0, midIdx), test: baseOf(10, midIdx, N), all: baseOf(10, 0, N) },
  } as const;

  // ---- 候選規則 ----
  type Cand = { rule: SellRule; hit: (t: number) => { ref: number; rise: number; inst: number | null } | null };
  const cands: Cand[] = [];
  for (const H of [5, 10] as const) {
    for (const W of [3, 5, 10]) {
      for (const p of [3, 5, 8]) {
        for (const k of [0.2, 0.3, 0.5]) {
          cands.push({
            rule: { id: `A-${W}-${p}-${k}-${H}`, family: "A", H, short: "漲而法人賣", label: `${W} 日漲 ≥ ${p}%，但 ${W} 日法人合計賣超 ≥ ${k} 倍日均量` },
            hit: (t) => {
              const s = instSum(t, W);
              const rise = (cl[t] / cl[t - W] - 1) * 100;
              return s != null && vol20[t] && rise >= p && s <= -k * vol20[t]! ? { ref: cl[t - W], rise, inst: s } : null;
            },
          });
        }
        for (const k of [0.3, 0.5, 1, 2, 3]) {
          cands.push({
            rule: { id: `B-${W}-${p}-${k}-${H}`, family: "B", H, short: "法人大買急漲", label: `${W} 日漲 ≥ ${p}%，且 ${W} 日法人合計買超 ≥ ${k} 倍日均量` },
            hit: (t) => {
              const s = instSum(t, W);
              const rise = (cl[t] / cl[t - W] - 1) * 100;
              return s != null && vol20[t] && rise >= p && s >= k * vol20[t]! ? { ref: cl[t - W], rise, inst: s } : null;
            },
          });
        }
      }
      for (const p of [5, 8, 10, 15, 20]) {
        cands.push({
          rule: { id: `D-${W}-${p}-${H}`, family: "D", H, short: "急漲", label: `${W} 日漲幅 ≥ ${p}%` },
          hit: (t) => {
            const rise = (cl[t] / cl[t - W] - 1) * 100;
            return rise >= p ? { ref: cl[t - W], rise, inst: instSum(t, W) } : null;
          },
        });
      }
    }
    for (const k of [1.5, 2, 2.5]) {
      cands.push({
        rule: { id: `F-${k}-${H}`, family: "F", H, short: "布林上軌", label: `收盤高於 20 日均線 + ${k} 倍標準差（布林通道上緣）` },
        hit: (t) => {
          const m = ma20[t];
          const d = sd20[t];
          if (m == null || d == null || d === 0) return null;
          return cl[t] >= m + k * d ? { ref: Math.round(m * 100) / 100, rise: (cl[t] / m - 1) * 100, inst: instSum(t, 5) } : null;
        },
      });
    }
    for (const L of [60, 120]) {
      for (const b of [0, 2]) {
        cands.push({
          rule: { id: `G-${L}-${b}-${H}`, family: "G", H, short: "區間高點", label: `收盤${b ? `距前 ${L} 日最高收盤 ${b}% 內` : `突破前 ${L} 日最高收盤`}` },
          hit: (t) => {
            const hi = prevMax(t, L);
            return hi != null && cl[t] >= hi * (1 - b / 100) ? { ref: hi, rise: (cl[t] / hi - 1) * 100, inst: instSum(t, 5) } : null;
          },
        });
      }
    }
    for (const r of [65, 70, 75]) {
      cands.push({
        rule: { id: `H-${r}-${H}`, family: "H", H, short: "RSI 過熱", label: `14 日 RSI ≥ ${r}` },
        hit: (t) => (rsi[t] != null && rsi[t]! >= r ? { ref: cl[t - 14], rise: (cl[t] / cl[t - 14] - 1) * 100, inst: instSum(t, 5) } : null),
      });
    }
    for (const b of [10, 12, 13, 15, 18, 20]) {
      cands.push({
        rule: { id: `E-${b}-${H}`, family: "E", H, short: "高檔轉弱", label: `前一天收盤高於 20 日均線 ≥ ${b}%，今天收黑` },
        hit: (t) => {
          const m = ma20[t - 1];
          if (m == null) return null;
          const bias = (cl[t - 1] / m - 1) * 100;
          return bias >= b && cl[t] < cl[t - 1] ? { ref: Math.round(m * 100) / 100, rise: bias, inst: instSum(t, 5) } : null;
        },
      });
    }
    for (const b of [3, 4, 6, 8, 10, 12, 15]) {
      cands.push({
        rule: { id: `C-${b}-${H}`, family: "C", H, short: "乖離過大", label: `收盤高於 20 日均線 ≥ ${b}%` },
        hit: (t) => {
          const m = ma20[t];
          if (m == null) return null;
          const rise = (cl[t] / m - 1) * 100;
          return rise >= b ? { ref: m, rise, inst: instSum(t, 5) } : null;
        },
      });
    }
  }

  const stat = (pts: SellPoint[], b: { avg: number | null }): RuleStats => {
    const v = pts.map((p) => p.ret).filter((x): x is number => x != null);
    const avg = v.length ? sum(v) / v.length : null;
    return {
      n: v.length,
      avg,
      down: v.length ? (v.filter((x) => x < 0).length / v.length) * 100 : null,
      base: b.avg,
      excess: avg != null && b.avg != null ? avg - b.avg : null,
    };
  };

  const ranked: RankedRule[] = [];
  for (const c of onlyId ? cands.filter((x) => x.rule.id === onlyId) : cands) {
    const H = c.rule.H as 5 | 10;
    const pts: (SellPoint & { i: number })[] = [];
    let last = -999;
    for (let t = 25; t < N; t++) {
      if (t - last < 10) continue;
      const h = c.hit(t);
      if (!h) continue;
      last = t;
      const e = t + 1;
      let low: number | null = null;
      let high: number | null = null;
      if (e + H < N) {
        const seg = cl.slice(e, e + H + 1).map((x) => (x / cl[e] - 1) * 100);
        low = Math.min(...seg);
        high = Math.max(...seg);
      }
      pts.push({
        i: t,
        date: rows[t].date,
        close: cl[t],
        refClose: Math.round(h.ref * 100) / 100,
        rise: h.rise,
        inst: h.inst,
        sellPrice: e < N ? cl[e] : null,
        after: e + H < N ? cl[e + H] : null,
        ret: fwd(t, H),
        low,
        high,
      });
    }
    const tr = pts.filter((p) => p.i < midIdx);
    const te = pts.filter((p) => p.i >= midIdx);
    const train = stat(tr, base[H].train);
    const test = stat(te, base[H].test);
    const all = pts.filter((p) => p.ret != null).length;
    if (!onlyId && (all < 5 || test.n < 2)) continue;
    const done = pts.filter((p) => p.low != null);
    ranked.push({
      rule: c.rule,
      train,
      test,
      all: stat(pts, base[H].all),
      // 後半段（沒拿來挑參數）也要：比一般日子差，而且至少一半的次數真的下跌
      // 前半段（挑參數）也要真的比一般日子差，後半段（驗證）比一般日子差且至少一半次數下跌
      validated:
        train.n >= 3 &&
        train.avg != null &&
        train.base != null &&
        train.avg < train.base &&
        test.avg != null &&
        test.base != null &&
        test.avg < test.base &&
        (test.down ?? 0) >= 50,
      thinTrain: false,
      points: pts.map(({ i: _i, ...p }) => p),
      avgLow: done.length ? sum(done.map((p) => p.low!)) / done.length : null,
      avgHigh: done.length ? sum(done.map((p) => p.high!)) / done.length : null,
    });
  }

  // 只用前半段排名：訊號後的實際報酬越低越好。
  // 樣本少時往「一般日子」的平均拉（相當於多加 4 筆一般日子），避免 3 次的極端值勝出。
  const score = (r: RankedRule) =>
    ((r.train.avg ?? 0) * r.train.n + (r.train.base ?? 0) * 4) / (r.train.n + 4);
  ranked.sort((a, b) => score(a) - score(b) || b.train.n - a.train.n);
  // 最佳＝依前半段排序、第一個通過後半段驗證的；都沒通過就用排第一的（並提示）
  for (const r of ranked) {
    r.thinTrain =
      r.train.n < 3 && r.all.avg != null && r.all.base != null && r.all.avg < r.all.base && (r.all.down ?? 0) >= 50 && r.all.n >= 5;
  }
  // 排名只用有足夠前半段樣本的規則；前半段太少的另外列出
  const thin = ranked.filter((r) => r.thinTrain).sort((a, b) => (a.all.avg ?? 0) - (b.all.avg ?? 0));
  const solid = onlyId ? [...ranked] : ranked.filter((r) => r.train.n >= 3);
  ranked.length = 0;
  ranked.push(...solid);
  const best = ranked.find((r) => r.validated) ?? ranked[0] ?? null;
  // 其他類型各取前半段最好的一組，方便比較
  const others: RankedRule[] = [];
  for (const fam of ["A", "B", "C", "D", "F", "G", "H"] as const) {
    const r = ranked.find((x) => x.rule.family === fam && x !== best);
    if (r) others.push(r);
  }
  // 前半段樣本不足、但整段期間有效的規則（例如漲過頭後轉弱，只在大漲段出現）：取最好的兩組
  const thinPick = thin.slice(0, 2);

  const lastIdx = N - 1;
  const lastPt = best?.points.at(-1);
  const active = lastPt && rows.findIndex((r) => r.date === lastPt.date) >= lastIdx - 4 ? lastPt : null;
  let note: string | null = null;
  if (!best) note = "資料或訊號太少，找不到前後兩段都有足夠樣本的規則。";
  else if (!best.validated)
    note = `前半段最好的規則，在後半段沒有通過驗證（${best.rule.H} 日後平均 ${best.test.avg?.toFixed(1)}%、一般日子 ${best.test.base?.toFixed(1)}%、下跌 ${best.test.down?.toFixed(0)}%），可能只是巧合，請保守看待。`;
  else if (best.all.n < 8) note = `只出現 ${best.all.n} 次，樣本很少，結果可能是運氣。`;

  return {
    code,
    from: rows[0].date,
    to: rows[lastIdx].date,
    mid,
    days: N,
    tested: cands.length,
    best,
    others: others.slice(0, 5),
    thin: thinPick,
    baseline: [5, 10].map((H) => ({ H, avg: base[H as 5 | 10].all.avg, down: base[H as 5 | 10].all.down })),
    avgVol: vol20[lastIdx],
    active,
    note,
    ...(opts.all ? { all: [...ranked, ...thin.filter((t) => !ranked.includes(t))] } : {}),
  };
}

export const fmtRate = pct;
