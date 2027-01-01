/**
 * 背景更新工作：手動更新、補抓期間、自動更新都走這裡，同時只跑一個（避免被交易所限流）。
 * 進度是真的：一個工作拆成很多步（一個月、一季、一天各一步），完成一步才加一。
 */
import { getDb } from "@/lib/data/db";

export interface Step {
  label: string;
  run: (log: (m: string) => void) => Promise<number>;
}

export interface JobView {
  id: number;
  title: string;
  source: "manual" | "auto";
  status: "running" | "done" | "cancelled";
  done: number;
  total: number;
  current: string | null;
  rows: number;
  failed: string[];
  logs: string[];
  started_at: string;
  ended_at: string | null;
}
export type JobRecord = Pick<JobView, "title" | "source" | "status" | "done" | "total" | "rows" | "started_at" | "ended_at"> & { failed: number };

// 存在 globalThis：開發模式熱更新、不同 API 路由都看得到同一個工作
const g = globalThis as { __crawlJob?: JobView & { cancel: boolean } };
const HISTORY = "crawl_history";

const now = () => {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

export const isJobRunning = () => g.__crawlJob?.status === "running";

export function getJob(): JobView | null {
  if (!g.__crawlJob) return null;
  const { cancel: _c, ...view } = g.__crawlJob;
  return { ...view, logs: view.logs.slice(-60) };
}

export function getJobHistory(): JobRecord[] {
  const row = getDb().prepare(`SELECT value FROM app_meta WHERE key = ?`).get(HISTORY) as { value: string } | undefined;
  try {
    return JSON.parse(row?.value ?? "[]") as JobRecord[];
  } catch {
    return [];
  }
}

/** 開始一個工作，馬上回傳；實際抓取在背景進行 */
export function startJob(title: string, steps: Step[], source: JobView["source"] = "manual"): JobView {
  if (isJobRunning()) throw new Error(`「${g.__crawlJob!.title}」還在進行中，請等它完成或先取消`);
  if (!steps.length) throw new Error("這個期間沒有需要抓的資料");
  const job = (g.__crawlJob = {
    id: Date.now(),
    title,
    source,
    status: "running",
    done: 0,
    total: steps.length,
    current: steps[0].label,
    rows: 0,
    failed: [],
    logs: [],
    started_at: now(),
    ended_at: null,
    cancel: false,
  } as JobView & { cancel: boolean });
  const log = (m: string) => {
    job.logs.push(m);
    if (job.logs.length > 400) job.logs.splice(0, 100);
    if (m.includes("失敗")) job.failed.push(m);
    console.log(m);
  };
  void (async () => {
    for (const s of steps) {
      if (job.cancel) break;
      job.current = s.label;
      try {
        job.rows += await s.run(log);
      } catch (err) {
        log(`[${s.label}] 失敗：${err instanceof Error ? err.message : err}`);
      }
      job.done++;
    }
    job.status = job.cancel && job.done < job.total ? "cancelled" : "done";
    job.current = null;
    job.ended_at = now();
    try {
      const { title: t, source: src, status, done, total, rows, started_at, ended_at } = job;
      const list = [{ title: t, source: src, status, done, total, rows, started_at, ended_at, failed: job.failed.length }, ...getJobHistory()].slice(0, 10);
      getDb()
        .prepare(`INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
        .run(HISTORY, JSON.stringify(list));
    } catch (err) {
      console.error("寫入更新紀錄失敗", err);
    }
  })();
  return getJob()!;
}

/** 取消：正在抓的那一步做完才停，已經抓到的都會留著 */
export function cancelJob() {
  if (g.__crawlJob?.status === "running") g.__crawlJob.cancel = true;
}
