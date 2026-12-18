/**
 * 個股買點最佳化：只用這一檔自己的資料，找出「之後最常上漲」的買點規則（和 sellOptimizer 同一套驗證方法）
 *
 * 候選規則（每一類都掃多組參數，參數每檔各自挑）：
 *   A 急跌法人沒賣：W 日跌 ≥ p%，這 W 天法人買賣超 ≥ 成交量 r%（賣壓不是法人）
 *   B 急跌法人有賣：W 日跌 ≥ p%，法人賣超 ≥ 成交量 3%（超跌反彈）
 *   C 急跌後法人確認：3 日跌 ≥ p% 後 10 日內，5 日法人買超 ≥ 成交量 k% 且至少 3 天買超（確認日進場）
 *   D 多頭回檔：季線往上、收盤在季線之上，股價從月線上方拉回到月線附近（±b%）
 *   E 法人連買：近 10 日法人買超 ≥ d 天，且 10 日合計買超 ≥ m 倍日均量
 *   F 乖離過深：收盤低於 20 日均線 ≥ b%
 *   G 法人轉買：前 7 天法人賣超 ≥ 0.5 倍日均量，最近 3 天轉為買超 ≥ k 倍日均量
 *   H 布林下軌：收盤低於 20 日均線 − k 倍標準差（依這檔自己的波動，低波動股也適用）
 *   I 區間低點：收盤接近或跌破前 L 日最低收盤（箱型整理股的下緣）
 *   J RSI 超賣：14 日 RSI ≤ r
 * B 類另外有「這檔自己的急跌門檻」：3 日跌幅落在前半段最差的 5%／10%（和圖上的急跌圈同一個定義）
 * 評估：訊號隔天收盤買進，看之後 H（10 或 20）個交易日的報酬，越高代表買得越對。
 * 防止過度配適：只用「前半段」挑參數，再看「後半段」是否仍比同期的一般日子好、而且至少一半次數上漲。
 * 同一檔 10 個交易日內只算一次。報酬未扣成本（整套策略回測才扣）。
 */
import { getDb } from "@/lib/data/db";

interface Row {
  date: string;
  close: number;
  vol: number;
  inst: number | null;
}

export type BuyFamily = "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H" | "I" | "J";

export interface BuyRule {
  id: string;
  family: BuyFamily;
  label: string;
  short: string;
  H: number;
}

export interface BuyStats {
  n: number;
  avg: number | null; // H 日後平均報酬 %
  up: number | null; // 上漲比例 %
  base: number | null; // 同期間任何一天買進的平均 %
  excess: number | null;
}

export interface BuyPoint {
  date: string;
  close: number;
  move: number; // 觸發時的漲跌或乖離 %
  inst: number | null; // 法人合計（張）
  buyPrice: number | null; // 隔天收盤
  after: number | null; // H 日後收盤
  ret: number | null; // %
  low: number | null; // H 日內最低（相對買進價）%
  high: number | null;
}

export interface RankedBuy {
  rule: BuyRule;
  train: BuyStats;
  test: BuyStats;
  all: BuyStats;
  validated: boolean;
  thinTrain: boolean;
  points: BuyPoint[];
  avgLow: number | null;
  avgHigh: number | null;
}

export interface BuyOptimization {
  code: string;
  from: string;
  to: string;
  mid: string;
  tested: number;
  best: RankedBuy | null;
  others: RankedBuy[];
  thin: RankedBuy[];
  active: BuyPoint | null; // 最佳規則最近 5 日內亮燈
  note: string | null;
  all?: RankedBuy[]; // 只有 opts.all 時回傳
}

const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);

/** 只算指定的一條規則（LINE 提醒、整套策略回測用；不套樣本數門檻） */
export function buyRulePoints(code: string, ruleId: string): RankedBuy | null {
  return optimizeBuy(code, ruleId)?.best ?? null;
}

export function optimizeBuy(code: string, onlyId?: string, opts: { all?: boolean } = {}): BuyOptimization | null {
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
  const ma = (n: number) => rows.map((_, t) => (t >= n - 1 ? sum(cl.slice(t - n + 1, t + 1)) / n : null));
  const ma20 = ma(20);
  const ma60 = ma(60);
  const win = (t: number, W: number) => rows.slice(t - W + 1, t + 1);
  const instSum = (t: number, W: number) => {
    const w = win(t, W);
    return w.some((x) => x.inst == null) ? null : sum(w.map((x) => x.inst ?? 0));
  };
  const volSum = (t: number, W: number) => sum(win(t, W).map((x) => x.vol));
  const instRatio = (t: number, W: number) => {
    const s = instSum(t, W);
    const v = volSum(t, W);
    return s == null || v <= 0 ? null : (s / v) * 100;
  };
  const fwd = (t: number, H: number) => (t + 1 + H < N ? (cl[t + 1 + H] / cl[t + 1] - 1) * 100 : null);
  const midIdx = Math.floor(N / 2);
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

  // 這檔自己的急跌門檻：只用前半段的 3 日報酬算百分位（不偷看後半段）
  const r3train = rows.slice(3, midIdx).map((_, i) => (cl[i + 3] / cl[i] - 1) * 100).sort((a, b) => a - b);
  const q = (x: number) => r3train[Math.floor(x * (r3train.length - 1))] ?? -5;


  const baseOf = (H: number, from: number, to: number) => {
    const v: number[] = [];
    for (let t = Math.max(60, from); t < to; t++) {
      const r = fwd(t, H);
      if (r != null) v.push(r);
    }
    return v.length ? sum(v) / v.length : null;
  };
  const base = {
    10: { train: baseOf(10, 0, midIdx), test: baseOf(10, midIdx, N), all: baseOf(10, 0, N) },
    20: { train: baseOf(20, 0, midIdx), test: baseOf(20, midIdx, N), all: baseOf(20, 0, N) },
  } as const;

  // 急跌後法人確認：先找出每個急跌事件的確認日（C 類用）
  const confirmOf = (p: number, k: number) => {
    const hits = new Map<number, { move: number; inst: number | null }>();
    let lastDrop = -999;
    for (let t = 63; t < N; t++) {
      const d = (cl[t] / cl[t - 3] - 1) * 100;
      if (d > -p || t - lastDrop < 10) continue;
      lastDrop = t;
      for (let u = t + 1; u <= Math.min(N - 1, t + 10); u++) {
        const r = instRatio(u, 5);
        const buyDays = win(u, 5).filter((x) => (x.inst ?? 0) > 0).length;
        if (r != null && r >= k && buyDays >= 3) {
          hits.set(u, { move: d, inst: instSum(u, 5) });
          break;
        }
      }
    }
    return hits;
  };

  type Hit = { move: number; inst: number | null } | null;
  type Cand = { rule: BuyRule; hit: (t: number) => Hit };
  const cands: Cand[] = [];
  for (const H of [10, 20] as const) {
    for (const W of [3, 5]) {
      for (const p of [4, 6, 8, 10, 12]) {
        for (const r of [-3, 0, 3]) {
          cands.push({
            rule: {
              id: `bA-${W}-${p}-${r}-${H}`,
              family: "A",
              H,
              short: "急跌法人沒賣",
              label: `${W} 日跌 ≥ ${p}%，這 ${W} 天法人${r < 0 ? `賣超不到成交量 ${-r}%` : r === 0 ? "沒有賣超" : `買超 ≥ 成交量 ${r}%`}`,
            },
            hit: (t) => {
              const d = (cl[t] / cl[t - W] - 1) * 100;
              const ir = instRatio(t, W);
              return d <= -p && ir != null && ir >= r ? { move: d, inst: instSum(t, W) } : null;
            },
          });
        }
      }
      for (const p of [3, 4, 5, 6, 8, 10, 12]) {
        cands.push({
          rule: { id: `bB-${W}-${p}-${H}`, family: "B", H, short: "急跌法人有賣", label: `${W} 日跌 ≥ ${p}%，法人賣超 ≥ 成交量 3%（超跌反彈）` },
          hit: (t) => {
            const d = (cl[t] / cl[t - W] - 1) * 100;
            const ir = instRatio(t, W);
            return d <= -p && ir != null && ir <= -3 ? { move: d, inst: instSum(t, W) } : null;
          },
        });
      }
    }
    for (const p of [5, 8, 10]) {
      for (const k of [3, 5, 8]) {
        let memo: Map<number, { move: number; inst: number | null }> | null = null;
        cands.push({
          rule: {
            id: `bC-${p}-${k}-${H}`,
            family: "C",
            H,
            short: "急跌後法人確認",
            label: `3 日跌 ≥ ${p}% 後 10 日內，5 日法人買超 ≥ 成交量 ${k}%（且至少 3 天買超）`,
          },
          hit: (t) => (memo ??= confirmOf(p, k)).get(t) ?? null,
        });
      }
    }
    for (const b of [-2, 0, 2]) {
      cands.push({
        rule: {
          id: `bD-${b}-${H}`,
          family: "D",
          H,
          short: "多頭回檔",
          label: `季線往上、股價在季線之上，從月線上方拉回到${b === 0 ? "月線" : b > 0 ? `月線上方 ${b}% 內` : `月線下方 ${-b}% 內`}`,
        },
        hit: (t) => {
          const m20 = ma20[t];
          const m60 = ma60[t];
          const m60p = ma60[t - 20];
          const m20p = ma20[t - 5];
          if (m20 == null || m60 == null || m60p == null || m20p == null) return null;
          const near = cl[t] <= m20 * (1 + b / 100) && cl[t] >= m20 * (1 + (b - 3) / 100);
          const wasAbove = cl[t - 5] >= m20p * (1 + (b + 3) / 100);
          return m60 > m60p && cl[t] > m60 && near && wasAbove ? { move: (cl[t] / m20 - 1) * 100, inst: instSum(t, 5) } : null;
        },
      });
    }
    for (const d of [6, 7, 8]) {
      for (const m of [0.3, 0.5, 1]) {
        cands.push({
          rule: { id: `bE-${d}-${m}-${H}`, family: "E", H, short: "法人連買", label: `近 10 日法人買超 ≥ ${d} 天，且 10 日合計買超 ≥ ${m} 倍日均量` },
          hit: (t) => {
            const w = win(t, 10);
            if (w.some((x) => x.inst == null) || !vol20[t]) return null;
            const days = w.filter((x) => (x.inst ?? 0) > 0).length;
            const s = sum(w.map((x) => x.inst ?? 0));
            return days >= d && s >= m * vol20[t]! ? { move: (cl[t] / cl[t - 10] - 1) * 100, inst: s } : null;
          },
        });
      }
    }
    for (const b of [3, 4, 6, 8, 10, 12, 15]) {
      cands.push({
        rule: { id: `bF-${b}-${H}`, family: "F", H, short: "乖離過深", label: `收盤低於 20 日均線 ≥ ${b}%` },
        hit: (t) => {
          const m = ma20[t];
          if (m == null) return null;
          const bias = (cl[t] / m - 1) * 100;
          return bias <= -b ? { move: bias, inst: instSum(t, 5) } : null;
        },
      });
    }
    for (const qq of [0.05, 0.1]) {
      const th = Math.min(q(qq), -2);
      cands.push({
        rule: {
          id: `bB-own-${qq}-${H}`,
          family: "B",
          H,
          short: "急跌法人有賣",
          label: `3 日跌 ≥ ${Math.abs(th).toFixed(1)}%（這檔最差的 ${Math.round(qq * 100)}%），法人賣超 ≥ 成交量 3%`,
        },
        hit: (t) => {
          const d = (cl[t] / cl[t - 3] - 1) * 100;
          const ir = instRatio(t, 3);
          return d <= th && ir != null && ir <= -3 ? { move: d, inst: instSum(t, 3) } : null;
        },
      });
    }
    for (const k of [1.5, 2, 2.5]) {
      cands.push({
        rule: { id: `bH-${k}-${H}`, family: "H", H, short: "布林下軌", label: `收盤低於 20 日均線 − ${k} 倍標準差（布林通道下緣）` },
        hit: (t) => {
          const m = ma20[t];
          const d = sd20[t];
          if (m == null || d == null || d === 0) return null;
          return cl[t] <= m - k * d ? { move: (cl[t] / m - 1) * 100, inst: instSum(t, 5) } : null;
        },
      });
    }
    for (const L of [60, 120]) {
      for (const b of [0, 2]) {
        cands.push({
          rule: { id: `bI-${L}-${b}-${H}`, family: "I", H, short: "區間低點", label: `收盤${b ? `距前 ${L} 日最低收盤 ${b}% 內` : `跌破前 ${L} 日最低收盤`}` },
          hit: (t) => {
            const lo = prevMin(t, L);
            return lo != null && cl[t] <= lo * (1 + b / 100) ? { move: (cl[t] / lo - 1) * 100, inst: instSum(t, 5) } : null;
          },
        });
      }
    }
    for (const r of [25, 30, 35]) {
      cands.push({
        rule: { id: `bJ-${r}-${H}`, family: "J", H, short: "RSI 超賣", label: `14 日 RSI ≤ ${r}` },
        hit: (t) => (rsi[t] != null && rsi[t]! <= r ? { move: (cl[t] / cl[t - 14] - 1) * 100, inst: instSum(t, 5) } : null),
      });
    }
    for (const k of [0.3, 0.5, 1]) {
      cands.push({
        rule: { id: `bG-${k}-${H}`, family: "G", H, short: "法人轉買", label: `前 7 天法人賣超 ≥ 0.5 倍日均量，最近 3 天轉為買超 ≥ ${k} 倍日均量` },
        hit: (t) => {
          const v = vol20[t];
          if (!v) return null;
          const recent = instSum(t, 3);
          const before = instSum(t - 3, 7);
          return recent != null && before != null && before <= -0.5 * v && recent >= k * v ? { move: (cl[t] / cl[t - 10] - 1) * 100, inst: recent } : null;
        },
      });
    }
  }

  const stat = (pts: BuyPoint[], b: number | null): BuyStats => {
    const v = pts.map((p) => p.ret).filter((x): x is number => x != null);
    const avg = v.length ? sum(v) / v.length : null;
    return {
      n: v.length,
      avg,
      up: v.length ? (v.filter((x) => x > 0).length / v.length) * 100 : null,
      base: b,
      excess: avg != null && b != null ? avg - b : null,
    };
  };

  const ranked: RankedBuy[] = [];
  for (const c of onlyId ? cands.filter((x) => x.rule.id === onlyId) : cands) {
    const H = c.rule.H as 10 | 20;
    const pts: (BuyPoint & { i: number })[] = [];
    let last = -999;
    for (let t = 63; t < N; t++) {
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
        move: Math.round(h.move * 10) / 10,
        inst: h.inst == null ? null : Math.round(h.inst),
        buyPrice: e < N ? cl[e] : null,
        after: e + H < N ? cl[e + H] : null,
        ret: fwd(t, H),
        low,
        high,
      });
    }
    const train = stat(pts.filter((p) => p.i < midIdx), base[H].train);
    const test = stat(pts.filter((p) => p.i >= midIdx), base[H].test);
    const allN = pts.filter((p) => p.ret != null).length;
    if (!onlyId && (allN < 5 || test.n < 2)) continue;
    const done = pts.filter((p) => p.low != null);
    ranked.push({
      rule: c.rule,
      train,
      test,
      all: stat(pts, base[H].all),
      // 前半段（挑參數）比一般日子好；後半段（驗證）也比一般日子好，而且至少一半次數上漲
      validated:
        train.n >= 3 &&
        train.avg != null &&
        train.base != null &&
        train.avg > train.base &&
        test.avg != null &&
        test.base != null &&
        test.avg > test.base &&
        (test.up ?? 0) >= 50,
      thinTrain: false,
      points: pts.map(({ i: _i, ...p }) => p),
      avgLow: done.length ? sum(done.map((p) => p.low!)) / done.length : null,
      avgHigh: done.length ? sum(done.map((p) => p.high!)) / done.length : null,
    });
  }

  // 只用前半段排名，樣本少時往一般日子拉（相當於多加 4 筆一般日子）
  const score = (r: RankedBuy) => ((r.train.avg ?? 0) * r.train.n + (r.train.base ?? 0) * 4) / (r.train.n + 4) - (r.train.base ?? 0);
  ranked.sort((a, b) => score(b) - score(a) || b.train.n - a.train.n);
  for (const r of ranked)
    r.thinTrain =
      r.train.n < 3 && r.all.avg != null && r.all.base != null && r.all.avg > r.all.base && (r.all.up ?? 0) >= 55 && r.all.n >= 5;
  const thin = ranked.filter((r) => r.thinTrain).sort((a, b) => (b.all.excess ?? 0) - (a.all.excess ?? 0));
  const solid = onlyId ? [...ranked] : ranked.filter((r) => r.train.n >= 3);
  const best = solid.find((r) => r.validated) ?? solid[0] ?? null;
  const others: RankedBuy[] = [];
  for (const fam of ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"] as const) {
    const r = solid.find((x) => x.rule.family === fam && x !== best);
    if (r) others.push(r);
  }
  const lastIdx = N - 1;
  const lastPt = best?.points.at(-1);
  const active = lastPt && rows.findIndex((r) => r.date === lastPt.date) >= lastIdx - 4 ? lastPt : null;
  let note: string | null = null;
  if (!best) note = "資料或訊號太少，找不到前後兩段都有足夠樣本的買點規則。";
  else if (!best.validated)
    note = `前半段最好的買點規則，在後半段沒有通過驗證（${best.rule.H} 日後平均 ${best.test.avg?.toFixed(1)}%、一般日子 ${best.test.base?.toFixed(1)}%），可能只是巧合，請保守看待。`;
  else if (best.all.n < 8) note = `只出現 ${best.all.n} 次，樣本很少，結果可能是運氣。`;

  return {
    code,
    from: rows[0].date,
    to: rows[lastIdx].date,
    mid: rows[midIdx].date,
    tested: cands.length,
    best,
    // 依前半段分數取最好的 5 個不同類型
    others: others.slice(0, 7),
    thin: thin.slice(0, 2),
    active,
    note,
    ...(opts.all ? { all: [...solid, ...thin.filter((t) => !solid.includes(t))] } : {}),
  };
}
