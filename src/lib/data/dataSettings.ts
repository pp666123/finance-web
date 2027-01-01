/** 設定頁的資料設定（存在 app_meta）：自動更新時間、首頁排行的預設期間 */
import { getDb } from "@/lib/data/db";
import { type CrawlKind, KINDS } from "@/lib/data/crawlPlans";

export interface AutoItem {
  on: boolean;
  /** 0 = 星期日 … 6 = 星期六 */
  days: number[];
  time: string; // HH:MM，這台電腦的時間
}
export type AutoSettings = Record<CrawlKind, AutoItem>;
export interface RankDefault {
  month: string; // latest 或 2026-10
  quarter: string; // latest 或 2026Q2
}

const DEFAULT_AUTO: AutoSettings = {
  quotes: { on: false, days: [1, 2, 3, 4, 5], time: "17:10" },
  revenue: { on: false, days: [1, 2, 3, 4, 5], time: "20:10" },
  financials: { on: false, days: [1, 4], time: "20:40" },
  statements: { on: false, days: [1, 4], time: "20:50" },
  dividends: { on: false, days: [1], time: "18:10" },
};

const read = <T,>(key: string, def: T): T => {
  const row = getDb().prepare(`SELECT value FROM app_meta WHERE key = ?`).get(key) as { value: string } | undefined;
  try {
    return row ? { ...def, ...(JSON.parse(row.value) as Partial<T>) } : def;
  } catch {
    return def;
  }
};
const write = (key: string, v: unknown) =>
  getDb().prepare(`INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, JSON.stringify(v));

export const getAuto = () => read<AutoSettings>("auto_update", DEFAULT_AUTO);

export function setAutoItem(kind: CrawlKind, item: AutoItem) {
  if (!KINDS.includes(kind)) throw new Error("未知的資料種類");
  const days = [...new Set((item.days ?? []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(item.time ?? "")) throw new Error("時間格式錯誤（請用 17:10）");
  if (item.on && !days.length) throw new Error("至少要選一天");
  getDb().transaction(() => {
    write("auto_update", { ...getAuto(), [kind]: { on: !!item.on, days, time: item.time } });
    // 從現在開始算：剛開啟或剛改時間時，不要把今天稍早的時間當成錯過而馬上執行
    write("auto_last", { ...getLastRuns(), [kind]: Date.now() });
  })();
}

export const getLastRuns = () => read<Partial<Record<CrawlKind, number>>>("auto_last", {});

/** 最近一次應該執行的時間（≤ now），往回找 7 天 */
export function lastDue(item: AutoItem, now = new Date()): Date | null {
  const [h, m] = item.time.split(":").map(Number);
  for (let i = 0; i <= 7; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i, h, m);
    if (d <= now && item.days.includes(d.getDay())) return d;
  }
  return null;
}
export function nextDue(item: AutoItem, now = new Date()): Date | null {
  if (!item.on) return null;
  const [h, m] = item.time.split(":").map(Number);
  for (let i = 0; i <= 7; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i, h, m);
    if (d > now && item.days.includes(d.getDay())) return d;
  }
  return null;
}

/** 取出到時間的項目並標記成已執行；用交易包起來，同時開兩個網站也只會有一邊執行 */
export function claimDue(now = new Date()): CrawlKind[] {
  return getDb()
    .transaction(() => {
      const auto = getAuto();
      const last = getLastRuns();
      const due = KINDS.filter((k) => {
        if (!auto[k].on) return false;
        const t = lastDue(auto[k], now);
        return t != null && (last[k] ?? 0) < t.getTime();
      });
      if (due.length) write("auto_last", { ...last, ...Object.fromEntries(due.map((k) => [k, now.getTime()])) });
      return due;
    })
    .immediate();
}

const DEFAULT_RANK: RankDefault = { month: "latest", quarter: "latest" };
export const getRankDefault = () => read<RankDefault>("rank_default", DEFAULT_RANK);
export function setRankDefault(v: Partial<RankDefault>) {
  const next = { ...getRankDefault(), ...v };
  if (next.month !== "latest" && !/^\d{4}-(0[1-9]|1[0-2])$/.test(next.month)) throw new Error("月份格式錯誤");
  if (next.quarter !== "latest" && !/^\d{4}Q[1-4]$/.test(next.quarter)) throw new Error("季度格式錯誤");
  write("rank_default", { month: next.month, quarter: next.quarter });
}
