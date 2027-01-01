"use client";

/** 設定 › 自動更新、首頁排行的預設期間 */
import { useState } from "react";
import type { CrawlKind } from "@/lib/data/crawlPlans";
import type { AutoItem, RankDefault } from "@/lib/data/dataSettings";
import type { DataSettingsView } from "@/lib/data/dataSettingsView";

const ROWS: { kind: CrawlKind; label: string; hint: string }[] = [
  { kind: "quotes", label: "股價與三大法人", hint: "收盤後約 16:00～17:00 公布" },
  { kind: "revenue", label: "月營收", hint: "每月 1～10 日陸續公布" },
  { kind: "financials", label: "季報", hint: "3/31、5/15、8/14、11/14 前公布" },
  { kind: "statements", label: "現金流與資產負債", hint: "和季報同時公布" },
  { kind: "dividends", label: "除權息", hint: "結果與預告" },
];
const DAYS = ["日", "一", "二", "三", "四", "五", "六"];
const ORDER = [1, 2, 3, 4, 5, 6, 0];

function useSave(initial: DataSettingsView) {
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState<{ text: string; bad: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (body: object) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/data-settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = (await res.json()) as DataSettingsView & { error?: string };
      setV(d);
      setMsg(d.error ? { text: d.error, bad: true } : { text: "已儲存", bad: false });
    } catch (e) {
      setMsg({ text: `無法連線到伺服器：${e instanceof Error ? e.message : e}`, bad: true });
    } finally {
      setBusy(false);
    }
  };
  return { v, msg, busy, save };
}

const Msg = ({ m }: { m: { text: string; bad: boolean } | null }) => (
  <span className={m?.bad ? "set-msg bad" : "set-msg"} aria-live="polite">
    {m?.text}
  </span>
);

export function AutoUpdate({ initial }: { initial: DataSettingsView }) {
  const { v, msg, busy, save } = useSave(initial);
  const change = (kind: CrawlKind, patch: Partial<AutoItem>) => save({ auto: { kind, item: { ...v.auto[kind], ...patch } } });
  return (
    <section className="panel section" aria-labelledby="au-h">
      <div className="panel-head">
        <h2 id="au-h">自動更新</h2>
        <span className="sub">到時間自動抓最新資料；網站沒開而錯過的，下次啟動會補跑一次</span>
        <Msg m={msg} />
      </div>
      <ul className="au-list">
        {ROWS.map((r) => {
          const it = v.auto[r.kind];
          return (
            <li key={r.kind} className={it.on ? undefined : "off"}>
              <label className="switch">
                <input type="checkbox" checked={it.on} disabled={busy} aria-label={`自動更新${r.label}`} onChange={() => change(r.kind, { on: !it.on })} />
                <span aria-hidden />
                <b>{r.label}</b>
              </label>
              <div className="au-days" role="group" aria-label={`${r.label}的更新日`}>
                {ORDER.map((d) => {
                  const on = it.days.includes(d);
                  return (
                    <button key={d} type="button" aria-pressed={on} aria-label={`星期${DAYS[d]}`} disabled={busy || (on && it.days.length === 1)} onClick={() => change(r.kind, { days: on ? it.days.filter((x) => x !== d) : [...it.days, d] })}>
                      {DAYS[d]}
                    </button>
                  );
                })}
              </div>
              {/* 離開欄位才存，避免打到一半就送出 */}
              <input
                key={it.time}
                type="time"
                defaultValue={it.time}
                disabled={busy}
                aria-label={`${r.label}的更新時間`}
                onBlur={(e) => e.target.value && e.target.value !== it.time && change(r.kind, { time: e.target.value })}
              />
              <span className="muted au-next">{it.on ? `下次 ${v.next[r.kind] ?? "—"}` : r.hint}</span>
            </li>
          );
        })}
      </ul>
      <p className="hint au-foot">
        自動更新只抓資料，不會推播 LINE；買賣訊號的掃描與推播仍由 Windows 排程（scripts\setup-schedule.ps1）執行。兩邊都開也沒關係，抓過的會略過。
      </p>
    </section>
  );
}

export function RankDefaults({ initial, months, quarters }: { initial: DataSettingsView; months: string[]; quarters: string[] }) {
  const { v, msg, busy, save } = useSave(initial);
  const pick = (key: keyof RankDefault, label: string, options: string[]) => (
    <label>
      {label}
      <select value={v.rank[key]} disabled={busy} onChange={(e) => save({ rank: { [key]: e.target.value } })}>
        <option value="latest">自動用最新一期（目前 {options[0] ?? "沒有資料"}）</option>
        {options.map((o) => (
          <option key={o} value={o}>{o}</option>
        ))}
      </select>
    </label>
  );
  return (
    <section className="panel section" aria-labelledby="rk-h">
      <div className="panel-head">
        <h2 id="rk-h">首頁排行的預設期間</h2>
        <span className="sub">打開首頁時先顯示哪一期；在首頁仍可隨時切換</span>
        <Msg m={msg} />
      </div>
      <div className="panel-body set-form">
        {pick("month", "月營收排行", months)}
        {pick("quarter", "EPS 排行與 EPS 年增", quarters)}
      </div>
    </section>
  );
}
