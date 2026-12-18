"use client";

/**
 * 個股 › 籌碼：三大法人（外資、投信、自營商）各自的買賣超走向
 *   每日：三色柱；累積：從區間第一天開始加總的線（看誰在持續買、誰在持續賣）
 *   區間預設 1 週，可以切到 1 年；下方列出每天的數字。
 */
import { useEffect, useMemo, useState } from "react";
import type { PriceInstPoint } from "@/lib/data/queries";
import { INST_COLORS, InstFlowChart } from "@/components/charts/Charts";

const RANGES = [
  { key: 5, label: "1 週" },
  { key: 10, label: "2 週" },
  { key: 20, label: "1 個月" },
  { key: 60, label: "3 個月" },
  { key: 120, label: "6 個月" },
  { key: 250, label: "1 年" },
] as const;
const WHO = [
  { k: "foreign", label: "外資" },
  { k: "trust", label: "投信" },
  { k: "dealer", label: "自營商" },
] as const;

const fmt = (v: number | null | undefined) => (v == null ? "—" : `${v > 0 ? "+" : ""}${Math.round(v).toLocaleString()}`);
const tone = (v: number | null | undefined) => (v == null || Math.round(v) === 0 ? "" : v > 0 ? "up" : "down");
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

export default function InstFlow({ data }: { data: PriceInstPoint[] }) {
  // 只算有法人資料的日子
  const rows = useMemo(() => data.filter((d) => d.foreign != null || d.trust != null || d.dealer != null), [data]);
  const [days, setDays] = useState<number>(5);
  const [mode, setMode] = useState<"daily" | "cum">("daily");
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem("inst-flow") ?? "null") as { days?: number; mode?: "daily" | "cum" } | null;
      if (v?.days && RANGES.some((r) => r.key === v.days)) setDays(v.days);
      if (v?.mode === "daily" || v?.mode === "cum") setMode(v.mode);
    } catch {
      /* 用預設 */
    }
  }, []);
  const save = (d: number, m: "daily" | "cum") => {
    setDays(d);
    setMode(m);
    try {
      localStorage.setItem("inst-flow", JSON.stringify({ days: d, mode: m }));
    } catch {
      /* 忽略 */
    }
  };

  const win = rows.slice(-days);
  const sum = (k: "foreign" | "trust" | "dealer" | "total") => win.reduce((s, x) => s + (x[k] ?? 0), 0);
  const buyDays = (k: "foreign" | "trust" | "dealer") => win.filter((x) => (x[k] ?? 0) > 0).length;
  const vol = win.reduce((s, x) => s + (x.volume ?? 0), 0);
  const chart = useMemo(() => {
    if (mode === "daily") return win.map((x) => ({ date: x.date, close: x.close, foreign: x.foreign, trust: x.trust, dealer: x.dealer }));
    let f = 0;
    let t = 0;
    let d = 0;
    return win.map((x) => {
      f += x.foreign ?? 0;
      t += x.trust ?? 0;
      d += x.dealer ?? 0;
      return { date: x.date, close: x.close, foreign: f, trust: t, dealer: d };
    });
  }, [win, mode]);

  if (!rows.length) return <div className="empty">還沒有這檔的三大法人資料。</div>;
  const from = win[0]?.date;
  const to = win.at(-1)?.date;

  return (
    <>
      <div className="if-bar">
        <div className="seg" role="group" aria-label="區間">
          {RANGES.map((r) => (
            <button key={r.key} type="button" aria-pressed={days === r.key} onClick={() => save(r.key, mode)} disabled={rows.length < 2}>
              {r.label}
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="顯示方式">
          <button type="button" aria-pressed={mode === "daily"} onClick={() => save(days, "daily")}>
            每日
          </button>
          <button type="button" aria-pressed={mode === "cum"} onClick={() => save(days, "cum")}>
            累積走向
          </button>
        </div>
        <span className="muted if-range">{from && to ? `${md(from)} ～ ${md(to)}，${win.length} 個交易日` : ""}</span>
      </div>

      <div className="if-sum">
        {WHO.map(({ k, label }) => {
          const v = sum(k);
          return (
            <div key={k} className="if-tile">
              <span className="if-who">
                <i style={{ background: INST_COLORS[k] }} />
                {label}
              </span>
              <b className={`num ${tone(v)}`}>{fmt(v)} 張</b>
              <small className="muted">
                {buyDays(k)}／{win.length} 天買超{vol > 0 ? `・佔成交量 ${((v / vol) * 100).toFixed(1)}%` : ""}
              </small>
            </div>
          );
        })}
        <div className="if-tile total">
          <span className="if-who">三大法人合計</span>
          <b className={`num ${tone(sum("total"))}`}>{fmt(sum("total"))} 張</b>
          <small className="muted">{vol > 0 ? `佔成交量 ${((sum("total") / vol) * 100).toFixed(1)}%` : ""}</small>
        </div>
      </div>

      <div className="chart-box if-chart">
        <InstFlowChart data={chart} mode={mode} />
      </div>
      <p className="if-legend muted">
        {WHO.map(({ k, label }) => (
          <span key={k}>
            <i style={{ background: INST_COLORS[k] }} />
            {label}
          </span>
        ))}
        <span>
          <i className="dash" />
          收盤價（右軸）
        </span>
        <span>{mode === "cum" ? "線往上＝區間內持續買超，往下＝持續賣超" : "柱子在 0 以上＝買超，以下＝賣超"}（單位：張）</span>
      </p>

      <details className="table-toggle" open={days <= 10}>
        <summary>每天的買賣超（{win.length} 天）</summary>
        <div className="table-scroll">
          <table className="data">
            <thead>
              <tr>
                <th className="left">日期</th>
                <th>收盤</th>
                <th>外資</th>
                <th>投信</th>
                <th>自營商</th>
                <th>合計</th>
                <th>成交量</th>
              </tr>
            </thead>
            <tbody>
              {[...win].reverse().map((x) => (
                <tr key={x.date}>
                  <td className="left num">{x.date}</td>
                  <td className="num">{x.close ?? "—"}</td>
                  <td className={`num ${tone(x.foreign)}`}>{fmt(x.foreign)}</td>
                  <td className={`num ${tone(x.trust)}`}>{fmt(x.trust)}</td>
                  <td className={`num ${tone(x.dealer)}`}>{fmt(x.dealer)}</td>
                  <td className={`num ${tone(x.total)}`}>{fmt(x.total)}</td>
                  <td className="num muted">{x.volume == null ? "—" : Math.round(x.volume).toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
