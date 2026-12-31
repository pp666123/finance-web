/**
 * 籌碼判定：數字由程式從官方資料算好，Gemini 依 skills/chip-cleanliness.md 的標準判燈號、寫解讀，不能自己填數字。
 * 要調整標準：改那個 md 檔存檔即可，不用改程式；SUPPLEMENT 只補充 md 沒寫清楚的邊界情況。
 * 回傳的燈號不完整就不存；文字裡出現資料沒有的數字會標示需要核對。
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { extractJson, generateText } from "@/lib/ai/gemini";
import { type ChipDimension, type ChipMetric, type ChipMonitor, type ChipVerdict, type ChipVersion, getChipState, type Light, LIGHTS, listChipVersions, saveChipVersion } from "@/lib/data/chipVerdict";
import { ensureChipData } from "@/lib/data/crawler/chips";
import { crawlInstDay } from "@/lib/data/crawler/daily";
import { logCrawl, type Market, saveInstitutional } from "@/lib/data/crawler/store";
import { getDb } from "@/lib/data/db";
import { getPriceInst, type PriceInstPoint } from "@/lib/data/queries";

const SKILL_FILE = path.join(process.cwd(), "skills", "chip-cleanliness.md");

export const DIMENSIONS = [
  { title: "真買盤檢驗", scope: "外資現股 vs. 借券賣出" },
  { title: "籌碼換手品質", scope: "法人接棒與賣壓消化" },
  { title: "散戶籌碼乾淨度", scope: "融資／融券／集保" },
  { title: "長線資金與濃度風險", scope: "外資占比與持股結構" },
] as const;

/** 整體判定只有三種，各對應一個燈號 */
const VERDICTS: Record<string, Light> = { 純正長線偏多: "green", 中性換手觀察: "yellow", "假買超/籌碼凌亂": "red" };

/** 標準沒寫清楚的邊界情況 */
const SURGE_LOTS = 500;
const SURGE_PCT = 5;
const SUPPLEMENT = `- 第 1 關「符合」：外資近期是買超方，而且借券賣出餘額持平、下降或只在雜訊內。外資正在連續賣超時，不能判「符合」。
- 第 1 關「未符合」：借券賣出餘額急增（近 5 日 +${SURGE_LOTS} 張以上，或占同期成交量 ${SURGE_PCT}% 以上），不論外資是同時買現股還是連續賣超。沒有急增就不能判「未符合」。
- 第 1 關「部分符合」：其他情況，例如外資連續賣超，但借券賣出沒有急增。
- 借券賣出幾十張的變動，即使連續幾天小增，也是雜訊，不算「同步增加」。
- 第 2 關：投信或外資任一方穩定承接另一方的賣壓，就是「符合」；承接力道弱，或當沖率接近 50% 以上時，是「部分符合」；外資與投信同時明顯賣超是「未符合」。
- 第 4 關：外資持股比未達 50%，且近 20 日持平或上升時，是「符合」；超過 35% 時仍判「符合」，但 reading 一定要寫出濃度風險。達 50% 以上時最多「部分符合」。
- 整體要判「純正長線偏多」，第 1 關必須是「符合」。`;

function loadCriteria(): { text: string; id: string } {
  if (!fs.existsSync(SKILL_FILE)) throw new Error("找不到判定標準 skills/chip-cleanliness.md");
  const text = fs.readFileSync(SKILL_FILE, "utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim();
  return { text, id: `chip-cleanliness@${createHash("sha1").update(text + SUPPLEMENT).digest("hex").slice(0, 7)}` };
}

const NAME: Record<Light, string> = { green: "符合", yellow: "部分符合", red: "未符合" };
const n0 = (v: number) => Math.round(v).toLocaleString("en-US");
const signed = (v: number, unit = " 張") => `${Math.round(v) > 0 ? "+" : ""}${n0(v)}${unit}`;
const md = (d: string) => `${d.slice(5, 7)}/${d.slice(8, 10)}`;

/** 從最新一天往回數連續買超（正）或賣超（負）的天數與合計 */
function streak(points: PriceInstPoint[], key: "foreign" | "trust" | "dealer") {
  const xs = points.filter((p) => p[key] != null).reverse();
  if (!xs.length) return null;
  const sign = Math.sign(xs[0][key]!);
  let days = 0;
  let sum = 0;
  for (const p of xs) {
    if (sign === 0 || Math.sign(p[key]!) !== sign) break;
    days++;
    sum += p[key]!;
  }
  return { date: xs[0].date, today: xs[0][key]!, sum5: xs.slice(0, 5).reduce((s, p) => s + p[key]!, 0), n5: Math.min(5, xs.length), days: days * sign, sum };
}
const streakText = (d: number) => (d === 0 ? "無買賣超" : `連 ${Math.abs(d)} ${d > 0 ? "買" : "賣"}`);

const pct = (v: number, digits = 2) => `${v > 0 ? "+" : ""}${v.toFixed(digits)}%`;
const total = (xs: (number | null)[]) => xs.reduce<number>((s, v) => s + (v ?? 0), 0);

/** 用來檢查判定有沒有違反標準的原始數值 */
interface Signals {
  /** 外資連續買（正）賣（負）超天數 */
  foreignDays: number | null;
  /** 借券賣出近 5 日增減（張）與占同期成交量 % */
  sbl5: number | null;
  sbl5Pct: number | null;
  foreignPct: number | null;
  foreignPct20: number | null;
}

/** 四個維度的官方數字；量價一律用法人資料已公布的那一天（basis），不和更新的收盤混在一起 */
export function officialMetrics(code: string): { metrics: ChipMetric[][]; missing: string[]; basis: string | null; levels: ChipMetric[]; points: PriceInstPoint[]; signals: Signals } {
  const db = getDb();
  const all = getPriceInst(code, 45);
  const basis = [...all].reverse().find((p) => p.foreign != null)?.date ?? null;
  const pts = basis ? all.filter((p) => p.date <= basis) : all;
  const dates = all.map((p) => p.date).reverse();
  const metrics: ChipMetric[][] = [[], [], [], []];
  const levels: ChipMetric[] = [];
  const missing: string[] = [];
  const signals: Signals = { foreignDays: null, sbl5: null, sbl5Pct: null, foreignPct: null, foreignPct20: null };

  /** 最近一筆，以及 n 個交易日前的變化 */
  const series = (column: "sbl" | "margin" | "foreign_pct") => {
    const rows = db.prepare(`SELECT date, ${column} AS v FROM chip_official WHERE code = ? AND ${column} IS NOT NULL ORDER BY date DESC LIMIT 60`).all(code) as { date: string; v: number }[];
    if (!rows.length) return null;
    const at = dates.indexOf(rows[0].date);
    const value = (n: number) => (at >= 0 ? rows.find((r) => r.date === dates[at + n])?.v : undefined);
    const diff = (n: number) => {
      const x = value(n);
      return x == null ? null : rows[0].v - x;
    };
    return { date: rows[0].date, v: rows[0].v, at, value, diff };
  };
  const changes = (s: NonNullable<ReturnType<typeof series>>, div: number) =>
    ([[1, "當日"], [5, "近 5 日"], [20, "近 20 日"]] as const)
      .map(([n, l]) => [l, s.diff(n)] as const)
      .filter((x): x is readonly [typeof x[0], number] => x[1] != null)
      .map(([l, d]) => `${l} ${signed(d / div)}`)
      .join("、");

  // 1. 真買盤
  const sbl = series("sbl");
  if (sbl) {
    // 連續增加或減少的天數（最多看 5 天）
    let run = 0;
    for (let n = 0; n < 5; n++) {
      const a = sbl.value(n);
      const b = sbl.value(n + 1);
      if (a == null || b == null || a === b) break;
      const dir = Math.sign(a - b);
      if (run !== 0 && Math.sign(run) !== dir) break;
      run += dir;
    }
    const d5 = sbl.diff(5);
    const vol5 = sbl.at >= 0 ? total([...all].reverse().slice(sbl.at, sbl.at + 5).map((p) => p.volume)) : 0;
    if (d5 != null) {
      signals.sbl5 = d5 / 1000;
      if (vol5 > 0) signals.sbl5Pct = (d5 / 1000 / vol5) * 100;
    }
    metrics[0].push({
      label: "借券賣出餘額",
      date: md(sbl.date),
      value: `${n0(sbl.v / 1000)} 張`,
      detail: [changes(sbl, 1000), Math.abs(run) >= 2 && `連 ${Math.abs(run)} 日${run > 0 ? "增加" : "減少"}`, d5 != null && vol5 > 0 && `近 5 日變化占同期成交量 ${pct((d5 / 1000 / vol5) * 100)}`].filter(Boolean).join("；"),
    });
  } else missing.push("借券賣出餘額");
  const f = streak(pts, "foreign");
  const last20 = pts.slice(-20);
  if (f) {
    signals.foreignDays = f.days;
    metrics[0].push({
      label: "外資現股",
      date: md(f.date),
      value: signed(f.today),
      detail: `${streakText(f.days)}；近 ${f.n5} 日合計 ${signed(f.sum5)}${last20.length === 20 ? `、近 20 日合計 ${signed(total(last20.map((p) => p.foreign)))}` : ""}`,
    });
    const buys = last20.filter((p) => (p.foreign ?? 0) > 0 && p.close != null);
    const qty = total(buys.map((p) => p.foreign));
    if (last20.length === 20 && qty > 0)
      metrics[0].push({ label: "外資買超均價（估）", date: md(f.date), value: `${(total(buys.map((p) => p.foreign! * p.close!)) / qty).toFixed(1)} 元`, detail: "近 20 日買超日的收盤價，依買超張數加權" });
  } else missing.push("外資買賣超");

  // 2. 換手品質
  for (const [key, label] of [["trust", "投信"], ["dealer", "自營商"]] as const) {
    const s = streak(pts, key);
    if (s) metrics[1].push({ label, date: md(s.date), value: signed(s.today), detail: `${streakText(s.days)}，合計 ${signed(s.sum)}；近 ${s.n5} 日合計 ${signed(s.sum5)}` });
    else missing.push(`${label}買賣超`);
  }
  const last = pts.at(-1);
  if (last?.total != null) metrics[1].push({ label: "三大法人合計", date: md(last.date), value: signed(last.total) });
  const dt = db.prepare(`SELECT o.date, o.daytrade * 100.0 / q.volume AS pct FROM chip_official o JOIN daily_quote q ON q.code = o.code AND q.date = o.date
                         WHERE o.code = ? AND o.daytrade IS NOT NULL AND q.volume > 0 ORDER BY o.date DESC LIMIT 1`).get(code) as { date: string; pct: number } | undefined;
  if (dt) metrics[1].push({ label: "當沖率", date: md(dt.date), value: `${dt.pct.toFixed(2)}%` });
  else missing.push("當沖率");
  if (last?.volume != null) {
    const vols = pts.slice(-21, -1).map((p) => p.volume).filter((v): v is number => v != null);
    const avg = vols.length === 20 ? total(vols) / 20 : null;
    const prev = pts.at(-2)?.close;
    const chg = last.close != null && prev ? (last.close / prev - 1) * 100 : null;
    metrics[1].push({
      label: "成交量",
      date: md(last.date),
      value: `${n0(last.volume)} 張`,
      detail: [avg && `前 20 日均量 ${n0(avg)} 張的 ${((last.volume / avg) * 100).toFixed(1)}%`, chg != null && `股價 ${pct(chg)}`].filter(Boolean).join("；"),
    });
  } else missing.push("成交量");

  // 3. 散戶
  const mg = series("margin");
  if (mg) {
    const r = db.prepare(`SELECT margin_limit, short FROM chip_official WHERE code = ? AND date = ?`).get(code, mg.date) as { margin_limit: number | null; short: number | null };
    const use = r.margin_limit ? `使用率 ${((mg.v / r.margin_limit) * 100).toFixed(2)}%` : "";
    metrics[2].push({ label: "融資餘額", date: md(mg.date), value: `${n0(mg.v)} 張`, detail: [use, changes(mg, 1)].filter(Boolean).join("；") });
    if (r.short != null) metrics[2].push({ label: "融券", date: md(mg.date), value: `${n0(r.short)} 張`, ...(mg.v > 0 ? { detail: `券資比 ${((r.short / mg.v) * 100).toFixed(2)}%` } : {}) });
  } else missing.push("融資融券");
  const h = db.prepare(`SELECT date, holders, big_pct, big_holders FROM chip_holders WHERE code = ? ORDER BY date DESC LIMIT 2`).all(code) as { date: string; holders: number | null; big_pct: number | null; big_holders: number | null }[];
  if (h[0]?.holders != null)
    metrics[2].push({ label: "總股東數", date: md(h[0].date), value: `${n0(h[0].holders)} 人`, ...(h[1]?.holders != null ? { detail: `較 ${md(h[1].date)} ${signed(h[0].holders - h[1].holders, " 人")}` } : {}) });
  else missing.push("總股東數");

  // 4. 長線資金
  const fp = series("foreign_pct");
  if (fp) {
    signals.foreignPct = fp.v;
    signals.foreignPct20 = fp.diff(20);
    const d = ([[5, "近 5 日"], [20, "近 20 日"]] as const)
      .map(([n, l]) => [l, fp.diff(n)] as const)
      .filter((x): x is readonly [typeof x[0], number] => x[1] != null)
      .map(([l, v]) => `${l} ${v > 0 ? "+" : ""}${v.toFixed(2)} 個百分點`);
    metrics[3].push({ label: "外資持股比", date: md(fp.date), value: `${fp.v.toFixed(2)}%`, ...(d.length ? { detail: d.join("、") } : {}) });
  } else missing.push("外資持股比");
  if (last20.length === 20 && last?.trust != null)
    metrics[3].push({ label: "投信近 20 日", date: md(last.date), value: signed(total(last20.map((p) => p.trust))), detail: "看內資是接手還是縮手" });
  if (h[0]?.big_pct != null) {
    const d = h[1]?.big_pct != null ? h[0].big_pct - h[1].big_pct : null;
    metrics[3].push({
      label: "千張大戶",
      date: md(h[0].date),
      value: `${h[0].big_pct.toFixed(2)}%`,
      detail: [h[0].big_holders != null && `${n0(h[0].big_holders)} 人`, d != null && `較 ${md(h[1].date)} ${d > 0 ? "+" : ""}${d.toFixed(2)} 個百分點`].filter(Boolean).join("；"),
    });
  } else missing.push("千張大戶");

  // 價位：月線與近 20 日收盤高低，給動態預警當門檻
  const closes = last20.map((p) => p.close).filter((v): v is number => v != null);
  if (last?.close != null && closes.length === 20) {
    const ma = total(closes) / 20;
    levels.push({ label: "收盤價", date: md(last.date), value: `${last.close} 元`, detail: `月線 ${pct((last.close / ma - 1) * 100)}` });
    levels.push({ label: "月線（20 日）", date: md(last.date), value: `${ma.toFixed(1)} 元` });
    levels.push({ label: "近 20 日收盤高低", date: md(last.date), value: `${Math.max(...closes)}／${Math.min(...closes)} 元` });
  }
  const newest = all.at(-1);
  if (newest?.close != null && newest.date !== last?.date)
    levels.push({ label: "最新收盤", date: md(newest.date), value: `${newest.close} 元`, detail: "當日法人籌碼尚未公布" });
  return { metrics, missing, basis, levels, points: pts, signals };
}

/** 判定和標準明確衝突的地方（只檢查能用數字確定的）；有衝突就請 Gemini 重判 */
export function conflicts(v: ChipVerdict, s: Signals): string[] {
  const out: string[] = [];
  const [d1, , , d4] = v.dimensions.map((d) => d.light);
  if (d1 === "green" && s.foreignDays != null && s.foreignDays <= -2) out.push(`外資連 ${-s.foreignDays} 賣，第 1 關不能是「符合」`);
  if (d1 === "red" && s.sbl5 != null && s.sbl5 < SURGE_LOTS && (s.sbl5Pct ?? 0) < SURGE_PCT)
    out.push(`借券賣出近 5 日 ${signed(s.sbl5)}，沒有急增，第 1 關不能是「未符合」`);
  if (s.foreignPct != null) {
    if (s.foreignPct >= 50 && d4 === "green") out.push(`外資持股比 ${s.foreignPct.toFixed(2)}% 已達 50% 以上，第 4 關最多「部分符合」`);
    if (s.foreignPct < 50 && s.foreignPct20 != null && s.foreignPct20 >= 0 && d4 !== "green")
      out.push(`外資持股比 ${s.foreignPct.toFixed(2)}% 未達 50%，且近 20 日沒有下降，第 4 關應該是「符合」（濃度風險寫在 reading）`);
  }
  if (v.light === "green" && d1 !== "green") out.push("第 1 關不是「符合」，整體不能是「純正長線偏多」");
  return out;
}

/** 官方資料沒有的數字（八大官股、主力等）：兩週內的從上一版沿用並標示，太舊的不帶 */
function carryOver(prev: ChipVerdict | undefined, metrics: ChipMetric[][], today: string): string[] {
  const kept: string[] = [];
  if (!prev) return kept;
  const year = Number(prev.updated.slice(0, 4));
  metrics.forEach((list, i) => {
    const old = prev.dimensions.find((d) => d.title === DIMENSIONS[i].title);
    for (const m of old?.metrics ?? []) {
      if (list.some((x) => x.label === m.label)) continue;
      // 日期只有月/日：以上一版的年份為準，比上一版還晚就是前一年的
      let day = prev.updated;
      if (m.date && /^\d{2}\/\d{2}$/.test(m.date)) {
        const rest = m.date.replace("/", "-");
        day = `${year}-${rest}` > prev.updated ? `${year - 1}-${rest}` : `${year}-${rest}`;
      } else if (m.carried) continue; // 沒有日期又已經沿用過一次，不再往下帶
      if ((new Date(today).getTime() - new Date(day).getTime()) / 86400_000 > 14) continue;
      list.push({ ...m, carried: true });
      kept.push(m.label);
    }
  });
  return [...new Set(kept)];
}

const str = (v: unknown) => (typeof v === "string" && v.trim() && v.trim() !== "null" ? v.trim() : "");
const strs = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean).slice(0, 5) : []);
const isLight = (v: unknown): v is Light => LIGHTS.includes(v as Light);
/** 標準用的三種判定 → 燈號 */
const STATUS: Record<string, Light> = { 符合: "green", 部分符合: "yellow", 未符合: "red" };

/** 帶單位的數字（張、%、人、倍、元） */
const numbersIn = (text: string) => [...text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(?:張|%|％|人|倍|元|個百分點)/g)].map((m) => m[1].replace(/,/g, ""));

type Raw = Partial<Record<"verdict" | "tagline" | "summary" | "pros" | "cons", unknown>> & {
  monitor?: Partial<Record<keyof ChipMonitor, unknown>>;
  dimensions?: Partial<Record<"no" | "status" | "reason" | "reading" | "watch", unknown>>[];
};

export function buildVerdict(
  raw: Raw,
  official: Pick<ReturnType<typeof officialMetrics>, "metrics" | "basis" | "levels">,
  facts: string,
  today: string,
  criteria: string,
): { note: ChipVerdict; warnings: string[] } {
  const title = str(raw.verdict).replace("／", "/");
  const light = VERDICTS[title];
  // 標題會自己加括號，模型多給的外層括號拿掉
  const tagline = str(raw.tagline).replace(/^[（(]([\s\S]*)[）)]$/, "$1").replace(/。$/, "");
  if (!light || !tagline || !str(raw.summary)) throw new Error("Gemini 沒有給出完整的整體判定，這次沒有存成新版本");
  const dimensions: ChipDimension[] = DIMENSIONS.map((d, i) => {
    const r = raw.dimensions?.find((x) => Number(x.no) === i + 1);
    const l = STATUS[str(r?.status)];
    if (!r || !l || !str(r.reason)) throw new Error(`Gemini 沒有判定「${d.title}」的燈號，這次沒有存成新版本`);
    return {
      title: d.title,
      scope: d.scope,
      light: l,
      reason: str(r.reason),
      metrics: official.metrics[i],
      reading: str(r.reading),
      ...(str(r.watch) ? { watch: str(r.watch) } : {}),
    };
  });
  const m = raw.monitor;
  if (!m || !isLight(m.light) || ![m.reason, m.green, m.yellow, m.red].every((x) => str(x))) throw new Error("Gemini 沒有給出完整的動態預警，這次沒有存成新版本");
  const monitor: ChipMonitor = {
    light: m.light,
    reason: str(m.reason),
    green: str(m.green),
    yellow: str(m.yellow),
    red: str(m.red),
    ...(str(m.upgrade) ? { upgrade: str(m.upgrade) } : {}),
  };
  const warnings: string[] = [];
  const note: ChipVerdict = {
    updated: today,
    ...(official.basis ? { basis: official.basis } : {}),
    criteria,
    light,
    title,
    tagline,
    summary: str(raw.summary),
    pros: strs(raw.pros),
    cons: strs(raw.cons),
    levels: official.levels,
    dimensions,
    monitor,
  };
  // 預警的門檻是 Gemini 依標準擬的，不在這裡檢查；其他文字只能引用資料裡的數字
  const known = new Set(numbersIn(facts).map(Number));
  const text = [tagline, note.summary, ...note.pros, ...note.cons, monitor.reason, ...dimensions.flatMap((d) => [d.reason ?? "", d.reading, d.watch ?? ""])].join("\n");
  const odd = [...new Set(numbersIn(text))].filter((x) => !known.has(Number(x)));
  if (odd.length) warnings.push(`解讀文字出現資料裡沒有的數字：${odd.join("、")}，請自行核對`);
  return { note, warnings };
}

const state = ((globalThis as { __chipJudging?: { code: string | null } }).__chipJudging ??= { code: null });

export async function judgeChips(code: string, name: string, market: Market): Promise<ChipVersion[]> {
  // 會連續向交易所發請求，全站一次只跑一檔，避免被限流
  if (state.code) throw new Error(`${state.code} 正在判定中，請等它完成`);
  state.code = code;
  try {
    const criteria = loadCriteria();
    const prev = getChipState(code).versions[0]?.note;
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const warnings: string[] = [];

    let pts = getPriceInst(code, 40);
    if (!pts.length) throw new Error("還沒有這檔的股價資料，請先更新收盤價");
    // 有收盤價但還沒有法人資料的最近幾天，先補上
    for (const p of pts.slice(-5).filter((x) => x.foreign == null)) {
      try {
        const n = saveInstitutional(await crawlInstDay(market, p.date));
        logCrawl("insti", market, p.date, n ? "ok" : "empty", n);
      } catch (err) {
        warnings.push(`${md(p.date)} 法人資料抓取失敗：${err instanceof Error ? err.message : err}`);
      }
      await new Promise((r) => setTimeout(r, Number(process.env.DAILY_DELAY_MS ?? 3000)));
    }
    pts = getPriceInst(code, 45);
    warnings.push(...(await ensureChipData(market, pts.map((p) => p.date).reverse())));

    const official = officialMetrics(code);
    const { metrics, missing, basis, levels } = official;
    const carried = carryOver(prev, metrics, today);
    if (missing.length) warnings.push(`缺少官方資料：${missing.join("、")}`);
    if (carried.length) warnings.push(`官方資料沒有提供、沿用上一版的數字：${carried.join("、")}`);
    if (metrics.some((m) => !m.some((x) => !x.carried))) throw new Error(`官方資料不足，沒辦法判定（${warnings.join("；")}）`);

    const line = (m: ChipMetric) =>
      `- ${m.label}${m.date ? `（${m.date}）` : ""}：${m.value}${m.detail ? `，${m.detail}` : ""}${m.carried ? "【沿用舊資料，僅供參考】" : ""}`;
    const facts = [
      ...DIMENSIONS.map((d, i) => `${i + 1}. ${d.title}（${d.scope}）\n${metrics[i].map(line).join("\n")}`),
      `價位\n${levels.map(line).join("\n") || "（資料不足）"}`,
    ].join("\n\n");
    const recent = official.points
      .slice(-10)
      .map((p) => `${md(p.date)} 收 ${p.close ?? "無"} 元，量 ${p.volume == null ? "無" : n0(p.volume)} 張，外資 ${p.foreign == null ? "未公布" : signed(p.foreign)}，投信 ${p.trust == null ? "未公布" : signed(p.trust)}，自營商 ${p.dealer == null ? "未公布" : signed(p.dealer)}`)
      .join("\n");
    // 標準換過的話，上一版的燈號沒有參考價值，不給模型看
    const before =
      prev && prev.criteria === criteria.id
        ? prev.dimensions.map((d, i) => `${i + 1}. ${d.title}：${NAME[d.light]}；${d.reading}`).join("\n") + `\n整體：${prev.title}`
        : "（沒有可比較的上一版）";

    const prompt = `請依照下面的判定標準，評估「${code} ${name}」的籌碼。今天是 ${today}，籌碼基準日是 ${basis ?? "不明"}。

【判定標準】
${criteria.text}

【判定標準的補充說明】
${SUPPLEMENT}

【已經蒐集好的數字】（標準裡的 Step 1 已由程式完成，全部來自證交所、櫃買中心與集保；你不能上網，也不要要求更多資料。沒有列出的項目，例如保管銀行分點，就略過不談）
${facts}

【到基準日為止的近 10 個交易日】
${recent}

【上一版的判定（只供對照，不要照抄）】
${before}

輸出規則：
- 輸出格式以下面的 JSON 為準，不要輸出標準裡的 Markdown 表格。
- summary、pros、cons、reason、reading 只能引用上面出現過的數字，不要自行計算或補充，引用時注意各數字的基準日。資料不足或訊號矛盾時判「部分符合」。
- verdict 只能是「純正長線偏多」「中性換手觀察」「假買超/籌碼凌亂」其中一個。
- tagline 是接在 verdict 後面括號裡的一句話，40 字以內，不放數字，依序寫：籌碼乾淨程度、屬於哪一種換手（用「」標出誰承接、誰調節）、有沒有假買超套利。句型例如：籌碼○○，屬「○○承接、○○調節」，○假買超套利。內容要依這檔的數字寫，不要照抄句型裡的字，也不要加外層括號。
- summary 用一到兩句說明，要點出是誰在承接、誰在賣、有沒有假買超。
- 四個維度的 status 只能是「符合」「部分符合」「未符合」；reason 用一句話說明關鍵數字；reading 用一到兩句解讀，如果和上一版不同，說明是什麼數字改變了；watch 是後續要觀察的條件，沒有就填 null。
- monitor 是動態預警燈號，和上面的籌碼判定分開看：light 是目前落在哪一級（green、yellow、red）；green、yellow、red 各寫出這檔適用的量化條件，張數門檻依這檔的成交量調整，價位只能用上面列出的月線或近 20 日高低；upgrade 寫出整體判定升一級需要什麼條件，已經是最好就填 null。
- 繁體中文，語氣中性。

只回傳 JSON，不要其他文字：
{"verdict":"...","tagline":"...","summary":"...","pros":["..."],"cons":["..."],"dimensions":[{"no":1,"status":"符合|部分符合|未符合","reason":"...","reading":"...","watch":"... 或 null"},{"no":2,...},{"no":3,...},{"no":4,...}],"monitor":{"light":"green|yellow|red","reason":"...","green":"...","yellow":"...","red":"...","upgrade":"... 或 null"}}`;

    const known = `${criteria.text}\n${SUPPLEMENT}\n${facts}\n${recent}\n${before}`;
    const ask = async (p: string) => {
      const { text, logId } = await generateText(p, "chip_verdict", code, 0);
      const json = extractJson(text) as Raw;
      getDb().prepare(`UPDATE llm_log SET parsed_json = ? WHERE id = ?`).run(JSON.stringify(json), logId);
      const { model } = getDb().prepare(`SELECT model FROM llm_log WHERE id = ?`).get(logId) as { model: string };
      const built = buildVerdict(json, official, known, today, criteria.id);
      return { ...built, note: { ...built.note, model }, logId, text, bad: conflicts(built.note, official.signals) };
    };
    let r = await ask(prompt);
    if (r.bad.length) {
      // 燈號仍由 Gemini 決定，只是把衝突點告訴它再判一次；還是衝突就照存並標示
      r = await ask(`${prompt}

【你上一次的回答】
${r.text}

這個回答和判定標準衝突：
${r.bad.map((x) => `- ${x}`).join("\n")}
請重新檢查，修正衝突的燈號與對應的文字，再輸出一次完整的 JSON。`);
      if (r.bad.length) warnings.unshift(...r.bad.map((x) => `判定和標準不一致：${x}`));
    }
    saveChipVersion(code, "gemini", r.note, [...r.warnings, ...warnings], r.logId);
    return listChipVersions(code);
  } finally {
    state.code = null;
  }
}
