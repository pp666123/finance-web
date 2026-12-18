"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { StockPlan } from "@/lib/strategy/stockPlan";
import type { PricePoint } from "@/lib/strategy/prices";
import { PriceInstChart, StrategyEquityChart, type ChipMark, type CurveLine } from "@/components/charts/Charts";
import ChartRange, { indexOfDate } from "@/components/charts/ChartRange";
import { pct, tone } from "./format";

/** 股價＋法人圖和它的日期範圍：換範圍、拖曳放大只重繪這一塊 */
export function PriceChartPanel({ prices, marks }: { prices: PricePoint[]; marks: ChipMark[] }) {
  const n = prices.length;
  const [range, setRange] = useState<[number, number]>([0, Math.max(0, n - 1)]);
  useEffect(() => setRange([0, Math.max(0, n - 1)]), [prices, n]);
  const safe: [number, number] = [Math.min(range[0], Math.max(0, n - 2)), Math.min(Math.max(range[1], 1), n - 1)];
  const dates = useMemo(() => prices.map((p) => p.date), [prices]);
  const chartData = useMemo(() => prices.slice(safe[0], safe[1] + 1), [prices, safe[0], safe[1]]);
  const onZoom = useCallback(
    (x: string, y: string) => setRange([indexOfDate(dates, x, "start"), indexOfDate(dates, y, "end")]),
    [dates],
  );
  return (
    <>
      <ChartRange dates={dates} range={safe} onChange={setRange} />
      <div className="chart-box">
        <PriceInstChart data={chartData} marks={marks} onZoom={onZoom} />
      </div>
    </>
  );
}

const EQ_LINES: CurveLine[] = [
  { key: "plan", label: "這檔的策略", color: "var(--rev)", active: true },
  { key: "hold", label: "一直持有", color: "var(--ink)", dashed: true },
  { key: "mkt", label: "0050", color: "var(--muted)", dashed: true },
];

/** 策略 vs 一直持有 vs 0050 的累積報酬；指到的日期數值寫在圖上方 */
export function PlanEquity({ plan }: { plan: StockPlan }) {
  const [hover, setHover] = useState<number | null>(null);
  const [range, setRange] = useState<[number, number]>([0, plan.equity.length - 1]);
  useEffect(() => {
    setRange([0, plan.equity.length - 1]);
    setHover(null);
  }, [plan]);
  const dates = useMemo(() => plan.equity.map((e) => e.date), [plan]);
  // 換股票時 plan 的天數會變，effect 重設之前先夾在範圍內
  const nEq = plan.equity.length;
  const e0 = Math.min(Math.max(range[1], 1), nEq - 1);
  const s0 = Math.min(Math.max(range[0], 0), Math.max(0, e0 - 1));
  const data = useMemo(() => {
    const win = plan.equity.slice(s0, e0 + 1);
    const b = win[0];
    const reb = (v: number | null, base: number | null) =>
      v == null || base == null ? null : Math.round(((1 + v / 100) / (1 + base / 100) - 1) * 10000) / 100;
    return win.map((p) => ({ date: p.date, plan: reb(p.plan, b.plan), hold: reb(p.hold, b.hold), mkt: reb(p.mkt, b.mkt) }));
  }, [plan, s0, e0]);
  const onZoom = useCallback((a: string, b: string) => setRange([indexOfDate(dates, a, "start"), indexOfDate(dates, b, "end")]), [dates]);
  const pt = data[Math.min(hover ?? data.length - 1, data.length - 1)];
  return (
    <figure className="cs-eq">
      <figcaption>
        <span className="cs-eq-date">{hover == null ? `${data[0]?.date.slice(2)} 起，至 ${pt?.date}` : pt?.date}</span>
        {EQ_LINES.map((l) => (
          <span key={l.key} className={`cs-eq-key ${l.active ? "on" : ""}`}>
            <i style={{ background: l.color, color: l.color }} className={l.dashed ? "dash" : ""} />
            {l.label}
            <b className={tone(pt?.[l.key as "plan"] as number | null)}>{pct(pt?.[l.key as "plan"] as number | null)}</b>
          </span>
        ))}
      </figcaption>
      <ChartRange dates={dates} range={[s0, e0]} onChange={(r) => { setHover(null); setRange(r); }} />
      <div className="chart-box short">
        <StrategyEquityChart data={data} lines={EQ_LINES} onHover={setHover} onZoom={onZoom} />
      </div>
    </figure>
  );
}
