"use client";

import Link from "next/link";
import { useState } from "react";
import type { Alert, StockHealth } from "@/lib/signals/financeAlerts";
import type { SignalRow } from "@/lib/notify/signals";
import { YoyBars, YoySpark } from "@/components/charts/Charts";
import { HoldingRemove } from "./Holdings";

type Filter = "all" | "high" | "mid" | "ok";

const LEVEL_TEXT = { high: "財報警示", mid: "財報注意", info: "財報正常", ok: "財報正常" } as const;
const SEV_TEXT = { high: "警示", mid: "注意", info: "提示" } as const;
const CAT_TEXT = { revenue: "月營收", eps: "EPS", margin: "利潤率", nonop: "業外", thesis: "假說追蹤" } as const;
const SIG = { buy: { icon: "▲", label: "買點" }, sell: { icon: "▼", label: "賣點" }, bottom: { icon: "◆", label: "落底" } } as const;
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

const METRICS: { key: keyof StockHealth["cells"]; label: string }[] = [
  { key: "revYoy", label: "月營收年增" },
  { key: "rev3m", label: "近 3 月營收年增" },
  { key: "epsYoy", label: "單季 EPS 年增" },
  { key: "epsYtd", label: "累計 EPS 年增" },
  { key: "gmChg", label: "毛利率年變化" },
  { key: "nonop", label: "業外佔稅前淨利" },
];

const isAttention = (s: StockHealth) => s.level === "high" || s.level === "mid";

function AlertItem({ a }: { a: Alert }) {
  return (
    <li className={`ab-alert sev-line-${a.severity}`}>
      <div className="ab-alert-head">
        <span className={`sev sev-${a.severity}`}>{SEV_TEXT[a.severity]}</span>
        <strong>{a.title}</strong>
        {a.isNew && a.severity !== "info" && <span className="sev sev-new">新</span>}
        <span className="ab-meta">
          {CAT_TEXT[a.category]}・{a.period}
        </span>
      </div>
      <p>{a.detail}</p>
    </li>
  );
}

function Row({ s, sigs, defaultOpen }: { s: StockHealth; sigs: SignalRow[]; defaultOpen: boolean }) {
  // 每種訊號只顯示最近一次
  const latest = (["buy", "sell", "bottom"] as const).map((k) => sigs.find((x) => x.kind === k)).filter((x): x is SignalRow => !!x);
  const main = s.alerts.filter((a) => a.severity !== "info");
  const shown = main.slice(0, 2);
  const more = main.length - shown.length;
  return (
    <details className={`ab-row lvl-edge-${s.level}`} open={defaultOpen}>
      <summary>
        <span className="ab-name">
          <span className="ab-stock">{s.name}</span>
          <span className="muted num">{s.code}</span>
          <span className={`ab-level lvl-${s.level}`}>{LEVEL_TEXT[s.level]}</span>
        </span>
        <span className="ab-reasons">
          {shown.length === 0 && <span className="muted">沒有觸發警示</span>}
          {shown.map((a) => (
            <span key={a.rule} className={`ab-reason rs-${a.severity}`}>
              {a.title}
              {a.short && <b className={`num st-${a.severity}`}> {a.short}</b>}
            </span>
          ))}
          {more > 0 && <span className="muted">另 {more} 項</span>}
        </span>
        <span className="ab-sigs">
          {latest.map((x) => (
            <span key={x.kind} className={`sig-chip k-${x.kind}`} title={x.detail ?? ""}>
              <span aria-hidden>{SIG[x.kind].icon}</span>
              {SIG[x.kind].label} {md(x.signal_date)}
            </span>
          ))}
        </span>
        <span className="ab-trend">
          <span className="ab-spark">
            <YoySpark data={s.yoyTrend} tone="risk" />
          </span>
          <span className={`ab-trend-val num st-${s.cells.revYoy.status}`}>{s.cells.revYoy.text}</span>
        </span>
        <span className="ab-price num">
          {s.close == null ? "—" : s.close.toLocaleString("zh-TW", { minimumFractionDigits: 2 })}
          {s.change != null && s.change !== 0 && (
            <span className={s.change > 0 ? "up" : "down"}>
              {" "}
              {s.change > 0 ? "▲" : "▼"}
              {Math.abs(s.change).toFixed(2)}
            </span>
          )}
        </span>
        <span className="ab-chevron" aria-hidden />
      </summary>
      <div className="ab-body">
        <div className="ab-main">
          {s.alerts.length > 0 && (
            <ul className="ab-alerts">
              {s.alerts.map((a) => (
                <AlertItem key={`${a.rule}-${a.period}`} a={a} />
              ))}
            </ul>
          )}
          {s.yoyTrend.length > 1 && <YoyBars data={s.yoyTrend} title="近 12 個月營收年增率" />}
          <h4 className="ab-sub">最近 10 個交易日的買賣訊號</h4>
          {sigs.length === 0 ? (
            <p className="muted ab-none">沒有出現買點、賣點或落底訊號。</p>
          ) : (
            <ul className="ab-siglist">
              {sigs.map((x) => (
                <li key={x.id}>
                  <span className={`sig-chip k-${x.kind}`}>
                    <span aria-hidden>{SIG[x.kind].icon}</span>
                    {SIG[x.kind].label}
                  </span>
                  <span className="num">{md(x.signal_date)}</span>
                  <span>{x.detail}</span>
                  {x.close != null && <span className="muted num">收盤 {x.close}</span>}
                  <span className="muted" title={x.notified_at ? `已推播 ${x.notified_at}` : x.notify_error ?? "還沒推播"}>
                    {x.notified_at ? "已通知" : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="ab-side">
          <dl className="ab-metrics">
            {METRICS.map((m) => {
              const c = s.cells[m.key];
              return (
                <div key={m.key} className={`ab-metric mt-${c.status}`}>
                  <dt>{m.label}</dt>
                  <dd className="num">{c.text}</dd>
                </div>
              );
            })}
          </dl>
          <div className="ab-links">
            <Link href={`/stock/${s.code}`} className="ab-link">財報</Link>
            <Link href={`/stock/${s.code}?tab=strategy`} className="ab-link">買賣策略</Link>
            <span className="ab-remove">
              <HoldingRemove code={s.code} name={s.name} />
              <span className="muted">移出自選股</span>
            </span>
          </div>
        </div>
      </div>
    </details>
  );
}

export default function WatchList({
  stocks,
  counts,
  signals,
}: {
  stocks: StockHealth[];
  counts: { total: number; high: number; mid: number; ok: number };
  signals: SignalRow[];
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const byCode = new Map<string, SignalRow[]>();
  for (const x of signals) byCode.set(x.code, [...(byCode.get(x.code) ?? []), x]);
  const withSig = (s: StockHealth) => (byCode.get(s.code)?.length ?? 0) > 0;
  const shown = stocks.filter((s) => filter === "all" || (filter === "ok" ? !isAttention(s) : s.level === filter));
  // 檔數不多、或有警示／有訊號的直接展開
  const autoOpen = stocks.length <= 3;

  const tabs: { key: Filter; label: string; n: number }[] = [
    { key: "all", label: "全部", n: counts.total },
    { key: "high", label: "財報警示", n: counts.high },
    { key: "mid", label: "財報注意", n: counts.mid },
    { key: "ok", label: "財報正常", n: counts.ok },
  ];

  return (
    <section className="panel section ab-panel">
      {counts.total >= 4 && (
        <div className="ab-toolbar" role="tablist" aria-label="篩選">
          {tabs
            .filter((t) => t.key === "all" || t.n > 0)
            .map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={filter === t.key}
                className={`ab-tab tab-${t.key}`}
                onClick={() => setFilter(t.key)}
              >
                {t.label}
                <span className="num">{t.n}</span>
              </button>
            ))}
        </div>
      )}
      <div className="ab-list">
        {shown.map((s) => (
          <Row key={s.code} s={s} sigs={byCode.get(s.code) ?? []} defaultOpen={autoOpen || (shown.length <= 6 && s === shown[0] && (isAttention(s) || withSig(s)))} />
        ))}
      </div>
    </section>
  );
}
