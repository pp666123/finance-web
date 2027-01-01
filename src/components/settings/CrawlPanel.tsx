"use client";

/** 設定 › 資料：更新最新資料、補抓指定期間，以及目前的更新進度 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRefresh } from "@/components/ui/useRefresh";
import type { CrawlKind } from "@/lib/data/crawlPlans";
import type { JobRecord, JobView } from "@/lib/data/jobs";

export interface CrawlState {
  job: JobView | null;
  history: JobRecord[];
}

const LATEST: { kind: CrawlKind; label: string }[] = [
  { kind: "quotes", label: "股價與三大法人" },
  { kind: "revenue", label: "月營收" },
  { kind: "financials", label: "季報" },
  { kind: "statements", label: "現金流與資產負債" },
  { kind: "dividends", label: "除權息" },
];
const STATUS = { running: "進行中", done: "完成", cancelled: "已取消" } as const;

/** 每一步大約幾秒（受交易所的請求間隔限制） */
const SECONDS: Record<CrawlKind, number> = { revenue: 16, financials: 12, statements: 18, quotes: 13, dividends: 10 };

function count(kind: CrawlKind, a: string, b: string): number {
  if (!a || !b) return 0;
  if (kind === "revenue") {
    const n = (s: string) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7));
    return n(b) - n(a) + 1;
  }
  if (kind === "financials" || kind === "statements") {
    const n = (s: string) => Number(s.slice(0, 4)) * 4 + Number(s.slice(5));
    return n(b) - n(a) + 1;
  }
  if (kind === "quotes") return Math.round(((new Date(b).getTime() - new Date(a).getTime()) / 86400_000 + 1) * (5 / 7));
  return Number(b) - Number(a) + 1;
}

function JobStatus({ job, onCancel }: { job: JobView; onCancel: () => void }) {
  const pct = Math.round((job.done / job.total) * 100);
  const running = job.status === "running";
  return (
    <div className="cj" aria-live="polite">
      <div className="cj-head">
        <b>{job.title}</b>
        <span className="muted num">
          {STATUS[job.status]}，{job.done} / {job.total}（{pct}%）{job.rows > 0 && `，寫入 ${job.rows.toLocaleString("zh-TW")} 筆`}
        </span>
        {running && (
          <button type="button" className="link-btn" onClick={onCancel}>
            取消
          </button>
        )}
      </div>
      <div className="cj-bar" role="progressbar" aria-valuemin={0} aria-valuemax={job.total} aria-valuenow={job.done} aria-label="更新進度">
        <span style={{ width: `${pct}%` }} />
      </div>
      {running && job.current && (
        <p className="cj-now">
          <span className="spinner" aria-hidden />
          正在抓 {job.current}
        </p>
      )}
      {job.failed.length > 0 && <p className="notice">有 {job.failed.length} 個失敗，重跑同一個期間會只補失敗的部分。最近一個：{job.failed.at(-1)}</p>}
      {job.logs.length > 0 && (
        <details className="table-toggle">
          <summary>詳細紀錄</summary>
          <pre className="log">{job.logs.join("\n")}</pre>
        </details>
      )}
    </div>
  );
}

export default function CrawlPanel({ initial, months, quarters, today }: { initial: CrawlState; months: string[]; quarters: string[]; today: string }) {
  const [refresh] = useRefresh();
  const [s, setS] = useState<CrawlState>(initial);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<CrawlKind>("revenue");
  const [force, setForce] = useState(false);
  const year = Number(today.slice(0, 4));
  const [range, setRange] = useState<Record<CrawlKind, [string, string]>>({
    revenue: [months[Math.min(35, months.length - 1)], months[0]],
    financials: [quarters[Math.min(11, quarters.length - 1)], quarters[0]],
    statements: [quarters[Math.min(14, quarters.length - 1)], quarters[0]],
    quotes: [`${year - 1}${today.slice(4)}`, today],
    dividends: [String(year - 2), String(year)],
  });
  const running = s.job?.status === "running";

  const load = useCallback(async () => {
    try {
      setS((await (await fetch("/api/crawl", { cache: "no-store" })).json()) as CrawlState);
    } catch {
      /* 網站重新啟動中，下一輪再試 */
    }
  }, []);
  // 進行中每 1.5 秒看一次進度；閒著時每 20 秒看一次，才看得到自動更新開始
  useEffect(() => {
    const t = setInterval(load, running ? 1500 : 20_000);
    return () => clearInterval(t);
  }, [load, running]);
  // 做完就重新整理頁面上的筆數與期間
  const was = useRef(running);
  useEffect(() => {
    if (was.current && !running) refresh();
    was.current = running;
  }, [running, refresh]);

  const send = async (method: "POST" | "DELETE", body?: object) => {
    setError(null);
    try {
      const res = await fetch("/api/crawl", { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      const d = (await res.json()) as CrawlState & { error?: string };
      setS({ job: d.job, history: d.history });
      if (d.error) setError(d.error);
    } catch (e) {
      setError(`無法連線到伺服器：${e instanceof Error ? e.message : e}`);
    }
  };

  const [a, b] = range[kind];
  const set = (i: 0 | 1, v: string) => setRange((r) => ({ ...r, [kind]: i === 0 ? [v, r[kind][1]] : [r[kind][0], v] }));
  const n = count(kind, a, b);
  const minutes = Math.max(1, Math.ceil((n * SECONDS[kind]) / 60));
  const field = (i: 0 | 1, label: string) => {
    const v = range[kind][i];
    const options = kind === "revenue" ? months : kind === "financials" || kind === "statements" ? quarters : kind === "dividends" ? Array.from({ length: year - 2012 }, (_, k) => String(year - k)) : null;
    return (
      <label>
        {label}
        {options ? (
          <select value={v} onChange={(e) => set(i, e.target.value)}>
            {options.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        ) : (
          <input type="date" value={v} min="2013-01-01" max={today} onChange={(e) => set(i, e.target.value)} />
        )}
      </label>
    );
  };

  return (
    <>
      <h3 className="set-h">更新最新資料</h3>
      <div className="set-btns">
        {LATEST.map((x) => (
          <button key={x.kind} type="button" className="btn" disabled={running} onClick={() => send("POST", { kind: x.kind })}>
            {x.label}
          </button>
        ))}
      </div>

      <h3 className="set-h">補抓指定期間</h3>
      <div className="set-form">
        <label>
          資料
          <select value={kind} onChange={(e) => setKind(e.target.value as CrawlKind)}>
            {LATEST.map((x) => (
              <option key={x.kind} value={x.kind}>{x.label}</option>
            ))}
          </select>
        </label>
        {field(0, "從")}
        {field(1, "到")}
        {kind !== "dividends" && (
          <label className="set-check">
            <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
            已有的也重抓
          </label>
        )}
        <button type="button" className="btn btn-inline btn-primary" disabled={running || n <= 0} onClick={() => send("POST", { kind, from: a, to: b, force })}>
          開始補抓
        </button>
      </div>
      <p className="hint">
        {n > 0 ? `共 ${n} ${kind === "revenue" ? "個月" : kind === "financials" || kind === "statements" ? "季" : kind === "quotes" ? "個平日左右" : "年"}，全部重抓約 ${minutes} 分鐘；` : "開始要早於結束；"}
        已經有的會略過。可以離開這一頁，會在背景繼續，但不要關閉網站。
      </p>

      {error && <p className="notice">{error}</p>}
      {s.job && <JobStatus job={s.job} onCancel={() => send("DELETE")} />}
      {s.history.length > 0 && (
        <details className="table-toggle">
          <summary>最近的更新紀錄（{s.history.length}）</summary>
          <div className="table-scroll">
            <table className="data">
              <thead>
                <tr>
                  <th>開始時間</th>
                  <th className="left">內容</th>
                  <th>結果</th>
                  <th>寫入筆數</th>
                </tr>
              </thead>
              <tbody>
                {s.history.map((h) => (
                  <tr key={h.started_at + h.title}>
                    <td className="num">{h.started_at.slice(0, 16)}</td>
                    <td className="left">{h.title}</td>
                    <td>
                      {STATUS[h.status]}
                      {h.failed > 0 && `，${h.failed} 個失敗`}
                    </td>
                    <td className="num">{h.rows.toLocaleString("zh-TW")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </>
  );
}
