/**
 * 個股籌碼分析：只用這一檔自己的歷史資料
 *
 * 1. 籌碼特性：法人買賣佔成交量多少、股價和法人買賣是否同步、法人買超後股價是否續漲
 * 2. 急跌後的反應：以這檔「自己的波動」定義急跌（3 日報酬落在自己最差的 5%），
 *    比較急跌時「法人沒賣」與「法人有賣」之後 10／20 日的表現，並和「隨便一天買進」的基準比較
 * 3. 目前狀態：最近 3 日跌幅是否達到這檔的急跌門檻、法人有沒有賣
 * 進場一律用訊號隔天收盤（法人資料收盤後才公布），報酬未扣成本。
 */
import { getDb } from "@/lib/data/db";

interface Row {
  date: string;
  close: number;
  vol: number; // 張
  inst: number | null; // 張
}

export interface Group {
  n: number;
  win10: number | null;
  avg10: number | null;
  win20: number | null;
  avg20: number | null;
  med20: number | null;
}

export interface DropEvent {
  date: string;
  close: number; // 急跌日收盤
  prevClose: number; // 急跌前（3 日前）收盤
  entryDate: string | null; // 隔天（進場日）
  entryPrice: number | null; // 隔天收盤＝進場價
  p10: number | null; // 進場後第 10 個交易日收盤
  p20: number | null; // 進場後第 20 個交易日收盤
  drop: number; // %
  instNet: number; // 3 日法人合計（張）
  instRatio: number; // %，法人 / 成交量
  sold: boolean;
  confirmDate: string | null;
  r10: number | null; // 急跌隔天收盤進場
  r20: number | null;
  c20: number | null; // 法人確認隔天收盤進場
}

export interface StockChipAnalysis {
  code: string;
  from: string;
  to: string;
  days: number;
  /** 這檔的急跌門檻（3 日報酬第 5 百分位，最寬 -4%） */
  threshold: number;
  soldLine: number; // 法人 / 成交量 < 此值 = 有賣
  /** 籌碼特性 */
  profile: {
    participation: number | null; // 每日 |法人買賣超| / 成交量 平均 %
    syncCorr: number | null; // 當日法人比例 vs 當日漲跌 相關係數
    sameDir: number | null; // 法人買超日上漲、賣超日下跌的比例 %
    leadCorr: number | null; // 5 日法人比例 vs 之後 5 日報酬
    buyNext5: number | null; // 5 日法人大買（前 20%）後 5 日平均報酬
    sellNext5: number | null; // 5 日法人大賣（後 20%）後 5 日平均報酬
  };
  groups: { notSold: Group; sold: Group; confirmed: Group; baseline: Group };
  drops: DropEvent[];
  now: {
    date: string;
    ret3: number;
    instRatio3: number | null;
    hit: boolean;
    text: string;
    /** 最近 10 個交易日內的急跌（沒有就是 null） */
    recent: { date: string; drop: number; sold: boolean; confirmDate: string | null } | null;
  };
  /** 籌碼特性的白話結論 */
  verdict: string[];
  /** 急跌後反應的白話結論：good＝法人沒賣的急跌值得留意、bad＝撿了沒比較好、even＝差不多、thin＝次數太少 */
  dropVerdict: { tone: "good" | "bad" | "even" | "thin"; text: string };
}

const sum = (a: number[]) => a.reduce((s, x) => s + x, 0);
const mean = (a: number[]) => (a.length ? sum(a) / a.length : null);
const median = (a: number[]) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
function corr(x: number[], y: number[]): number | null {
  const n = x.length;
  if (n < 30) return null;
  const mx = sum(x) / n;
  const my = sum(y) / n;
  let a = 0, bx = 0, by = 0;
  for (let i = 0; i < n; i++) {
    a += (x[i] - mx) * (y[i] - my);
    bx += (x[i] - mx) ** 2;
    by += (y[i] - my) ** 2;
  }
  return bx && by ? a / Math.sqrt(bx * by) : null;
}
const quantile = (a: number[], q: number) => {
  const s = [...a].sort((x, y) => x - y);
  return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.floor(q * (s.length - 1))))] : null;
};

function group(rets10: (number | null)[], rets20: (number | null)[]): Group {
  const a = rets10.filter((x): x is number => x != null);
  const b = rets20.filter((x): x is number => x != null);
  return {
    n: Math.max(a.length, b.length),
    win10: a.length ? (a.filter((x) => x > 0).length / a.length) * 100 : null,
    avg10: mean(a),
    win20: b.length ? (b.filter((x) => x > 0).length / b.length) * 100 : null,
    avg20: mean(b),
    med20: median(b),
  };
}

export function analyzeStockChips(code: string): StockChipAnalysis | null {
  const rows = getDb()
    .prepare(
      `SELECT q.date, q.close, COALESCE(q.volume, 0) / 1000.0 AS vol, i.total_net / 1000.0 AS inst
       FROM daily_quote q LEFT JOIN institutional i ON i.code = q.code AND i.date = q.date
       WHERE q.code = ? AND q.close IS NOT NULL ORDER BY q.date`,
    )
    .all(code) as Row[];
  if (rows.length < 60) return null;
  const N = rows.length;
  const fwd = (from: number, h: number) => (from + h < N ? (rows[from + h].close / rows[from].close - 1) * 100 : null);

  // ---- 1. 籌碼特性 ----
  const part: number[] = [];
  const sx: number[] = [], sy: number[] = [];
  let same = 0, dirN = 0;
  for (let t = 1; t < N; t++) {
    const r = rows[t];
    if (r.inst == null || r.vol <= 0) continue;
    const ratio = (r.inst / r.vol) * 100;
    const ret = (r.close / rows[t - 1].close - 1) * 100;
    part.push(Math.abs(ratio));
    sx.push(ratio);
    sy.push(ret);
    if (r.inst !== 0 && ret !== 0) {
      dirN++;
      if (Math.sign(r.inst) === Math.sign(ret)) same++;
    }
  }
  const lx: number[] = [], ly: number[] = [];
  for (let t = 5; t + 5 < N; t++) {
    const w = rows.slice(t - 4, t + 1);
    if (w.some((x) => x.inst == null)) continue;
    const v = sum(w.map((x) => x.vol));
    if (v <= 0) continue;
    lx.push((sum(w.map((x) => x.inst ?? 0)) / v) * 100);
    ly.push((rows[t + 5].close / rows[t].close - 1) * 100);
  }
  const hi = quantile(lx, 0.8);
  const lo = quantile(lx, 0.2);
  const profile = {
    participation: mean(part),
    syncCorr: corr(sx, sy),
    sameDir: dirN ? (same / dirN) * 100 : null,
    leadCorr: corr(lx, ly),
    buyNext5: hi == null ? null : mean(ly.filter((_, i) => lx[i] >= hi)),
    sellNext5: lo == null ? null : mean(ly.filter((_, i) => lx[i] <= lo)),
  };

  // ---- 2. 急跌（以自己的波動為準） ----
  const r3: number[] = [];
  for (let t = 3; t < N; t++) r3.push((rows[t].close / rows[t - 3].close - 1) * 100);
  const threshold = Math.min(quantile(r3, 0.05) ?? -4, -4);
  const soldLine = -3;
  const drops: DropEvent[] = [];
  let last = -999;
  for (let t = 3; t < N; t++) {
    if (t - last < 10) continue;
    const d = (rows[t].close / rows[t - 3].close - 1) * 100;
    if (d > threshold) continue;
    const w = rows.slice(t - 2, t + 1);
    if (w.some((x) => x.inst == null)) continue;
    last = t;
    const vs = sum(w.map((x) => x.vol));
    const net = sum(w.map((x) => x.inst ?? 0));
    const ratio = vs > 0 ? (net / vs) * 100 : 0;
    let conf: number | null = null;
    for (let k = t + 2; k <= Math.min(t + 11, N - 1); k++) {
      const w5 = rows.slice(k - 4, k + 1);
      if (w5.some((x) => x.inst == null)) continue;
      const v5 = sum(w5.map((x) => x.vol));
      if (v5 > 0 && sum(w5.map((x) => x.inst ?? 0)) / v5 >= 0.05 && w5.filter((x) => (x.inst ?? 0) > 0).length >= 3) {
        conf = k;
        break;
      }
    }
    drops.push({
      date: rows[t].date,
      close: rows[t].close,
      prevClose: rows[t - 3].close,
      entryDate: t + 1 < N ? rows[t + 1].date : null,
      entryPrice: t + 1 < N ? rows[t + 1].close : null,
      p10: t + 11 < N ? rows[t + 11].close : null,
      p20: t + 21 < N ? rows[t + 21].close : null,
      drop: d,
      instNet: net,
      instRatio: ratio,
      sold: ratio < soldLine,
      confirmDate: conf != null ? rows[conf].date : null,
      r10: fwd(t + 1, 10),
      r20: fwd(t + 1, 20),
      c20: conf != null ? fwd(conf + 1, 20) : null,
    });
  }
  const notSold = drops.filter((e) => !e.sold);
  const sold = drops.filter((e) => e.sold);
  const confirmed = notSold.filter((e) => e.confirmDate);
  const all10: number[] = [], all20: number[] = [];
  for (let t = 20; t < N; t++) {
    const a = fwd(t, 10);
    const b = fwd(t, 20);
    if (a != null) all10.push(a);
    if (b != null) all20.push(b);
  }
  const groups = {
    notSold: group(notSold.map((e) => e.r10), notSold.map((e) => e.r20)),
    sold: group(sold.map((e) => e.r10), sold.map((e) => e.r20)),
    confirmed: group(confirmed.map(() => null), confirmed.map((e) => e.c20)),
    baseline: group(all10, all20),
  };

  // ---- 3. 目前狀態 ----
  const lastI = N - 1;
  const ret3 = (rows[lastI].close / rows[lastI - 3].close - 1) * 100;
  const w3 = rows.slice(lastI - 2, lastI + 1);
  const v3 = sum(w3.map((x) => x.vol));
  const instRatio3 = w3.some((x) => x.inst == null) || v3 <= 0 ? null : (sum(w3.map((x) => x.inst ?? 0)) / v3) * 100;
  const hit = ret3 <= threshold;
  const lastDrop = drops.at(-1);
  const recent = lastDrop && rows.findIndex((r) => r.date === lastDrop.date) >= lastI - 10 ? lastDrop : null;
  const text = recent
    ? `${recent.date.slice(5).replace("-", "/")} 3 日跌 ${Math.abs(recent.drop).toFixed(1)}%（達這檔的急跌門檻），法人${recent.sold ? "有賣" : "沒賣"}（${recent.instRatio > 0 ? "+" : ""}${recent.instRatio.toFixed(1)}% 量）${recent.confirmDate ? `，${recent.confirmDate.slice(5).replace("-", "/")} 法人已連續買超確認` : !recent.sold ? "，等法人買超確認" : ""}。`
    : `最近 3 日 ${ret3 > 0 ? "+" : ""}${ret3.toFixed(1)}%，${hit ? "達到" : "未達"}這檔的急跌門檻（${threshold.toFixed(1)}%）。`;

  // ---- 白話結論 ----
  const verdict: string[] = [];
  const p = profile;
  if (p.syncCorr != null) {
    verdict.push(
      p.syncCorr >= 0.3
        ? `法人影響力大：股價和法人買賣高度同步（相關係數 ${p.syncCorr.toFixed(2)}），法人動向是這檔的重要指標。`
        : p.syncCorr >= 0.15
          ? `法人有一定影響力：股價和法人買賣中度同步（相關係數 ${p.syncCorr.toFixed(2)}）。`
          : `法人影響力小：股價和法人買賣幾乎不同步（相關係數 ${p.syncCorr.toFixed(2)}），漲跌多由散戶或主力決定，籌碼背離訊號參考價值低。`,
    );
  }
  if (p.leadCorr != null && p.buyNext5 != null && p.sellNext5 != null) {
    verdict.push(
      p.leadCorr >= 0.1
        ? `法人買超有延續性：5 日大買後平均 ${fmt(p.buyNext5)}、大賣後 ${fmt(p.sellNext5)}，跟著法人方向較有利。`
        : p.leadCorr <= -0.1
          ? `法人買超後常回檔：5 日大買後平均 ${fmt(p.buyNext5)}、大賣後 ${fmt(p.sellNext5)}，法人可能偏短線操作。`
          : `法人買賣對之後 5 日走勢沒有明顯預測力（大買後 ${fmt(p.buyNext5)}、大賣後 ${fmt(p.sellNext5)}）。`,
    );
  }
  const g = groups;
  const base20 = g.baseline.avg20;
  let dropVerdict: StockChipAnalysis["dropVerdict"];
  if (drops.length === 0) dropVerdict = { tone: "thin", text: "這段期間沒有出現夠兇的急跌，沒辦法判斷。" };
  else if (g.notSold.n < 3)
    dropVerdict = { tone: "thin", text: `急跌只有 ${drops.length} 次（法人沒賣 ${notSold.length} 次、有賣 ${sold.length} 次），次數太少，下面的數字只能參考。` };
  else if (g.notSold.avg20 != null && base20 != null && g.notSold.avg20 >= base20 + 2 && (g.notSold.win20 ?? 0) >= 55)
    dropVerdict = {
      tone: "good",
      text: `值得留意：這檔急跌時如果法人沒跟著賣，之後 20 天平均 ${fmt(g.notSold.avg20)}、${(g.notSold.win20 ?? 0).toFixed(0)}% 的機率是漲的，比平常隨便買（${fmt(base20)}）好。${
        g.sold.n >= 3 && g.sold.avg20 != null && g.sold.avg20 < g.notSold.avg20 - 2 ? `法人也在賣的急跌就差很多（${fmt(g.sold.avg20)}），先避開。` : ""
      }`,
    };
  else if (g.notSold.avg20 != null && base20 != null && g.notSold.avg20 <= base20)
    dropVerdict = { tone: "bad", text: `不建議撿：這檔急跌後就算法人沒賣，之後 20 天平均 ${fmt(g.notSold.avg20)}，沒有比平常隨便買（${fmt(base20)}）好。` };
  else
    dropVerdict = {
      tone: "even",
      text: `差別不大：急跌且法人沒賣時，之後 20 天平均 ${fmt(g.notSold.avg20 ?? 0)}，和平常隨便買（${fmt(base20 ?? 0)}）差不多，不是明顯的機會。`,
    };

  return {
    code,
    from: rows[0].date,
    to: rows[lastI].date,
    days: N,
    threshold,
    soldLine,
    profile,
    groups,
    drops,
    now: {
      date: rows[lastI].date,
      ret3,
      instRatio3,
      hit,
      text,
      recent: recent ? { date: recent.date, drop: recent.drop, sold: recent.sold, confirmDate: recent.confirmDate } : null,
    },
    verdict,
    dropVerdict,
  };
}

function fmt(v: number) {
  return `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
}
