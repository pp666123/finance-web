"use client";

import { memo, useEffect, useMemo, useRef, useState, type ComponentType, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  usePlotArea,
} from "recharts";

const axis = { fontSize: 12, fill: "var(--muted)" };
const tooltipStyle = {
  contentStyle: {
    background: "var(--surface)",
    border: "1px solid var(--line)",
    borderRadius: 6,
    fontSize: 13,
    color: "var(--ink)",
  },
  labelStyle: { color: "var(--muted)", marginBottom: 4 },
  cursor: { fill: "var(--line-soft)" },
};

const n2 = (v: unknown, d = 2) =>
  typeof v === "number" && Number.isFinite(v)
    ? v.toLocaleString("zh-TW", { minimumFractionDigits: d, maximumFractionDigits: d })
    : "—";

export interface RevenueDatum {
  label: string;
  revenue: number | null; // 億
  yoy: number | null;
}

function RevenueChartImpl({ data }: { data: RevenueDatum[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={data} margin={{ top: 12, right: 8, bottom: 0, left: 8 }}>
        <CartesianGrid vertical={false} stroke="var(--line-soft)" />
        <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={{ stroke: "var(--line)" }} minTickGap={16} />
        <YAxis yAxisId="rev" tick={axis} tickLine={false} axisLine={false} width={56}
          tickFormatter={(v: number) => n2(v, v >= 100 ? 0 : 1)} />
        <YAxis yAxisId="yoy" orientation="right" tick={axis} tickLine={false} axisLine={false} width={48}
          tickFormatter={(v: number) => `${v}%`} />
        <ReferenceLine yAxisId="yoy" y={0} stroke="var(--line)" />
        <Tooltip
          {...tooltipStyle}
          formatter={(v, name) => (name === "yoy" ? [`${n2(v, 1)}%`, "年增率"] : [`${n2(v)} 億`, "營收"])}
        />
        <Bar yAxisId="rev" dataKey="revenue" fill="var(--rev)" radius={[2, 2, 0, 0]} maxBarSize={22} />
        <Line yAxisId="yoy" dataKey="yoy" stroke="var(--up)" strokeWidth={1.75} dot={false} connectNulls type="monotone" />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export interface QuarterDatum {
  label: string;
  eps: number | null;
  gross_margin: number | null;
  operating_margin: number | null;
}

function EpsChartImpl({ data }: { data: QuarterDatum[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={data} margin={{ top: 12, right: 8, bottom: 0, left: 8 }}>
        <CartesianGrid vertical={false} stroke="var(--line-soft)" />
        <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={{ stroke: "var(--line)" }} minTickGap={8} />
        <YAxis tick={axis} tickLine={false} axisLine={false} width={44} />
        <ReferenceLine y={0} stroke="var(--line)" />
        <Tooltip {...tooltipStyle} formatter={(v) => [`${n2(v)} 元`, "單季 EPS"]} />
        <Bar dataKey="eps" radius={[2, 2, 0, 0]} maxBarSize={28}>
          {data.map((d) => (
            <Cell key={d.label} fill={(d.eps ?? 0) < 0 ? "var(--down)" : "var(--eps)"} />
          ))}
        </Bar>
      </ComposedChart>
    </ResponsiveContainer>
  );
}

/**
 * 拖曳縮放：在圖上按住滑鼠拖一段，放開後呼叫 onZoom(起日, 迄日)。
 * 回傳要掛到 chart 上的事件與拖曳中的選取區。
 */
type ChartMouse = { activeTooltipIndex?: unknown } | null | undefined;
/**
 * 拖曳縮放。recharts 3 的 chart 收不到 mousedown，所以：
 * 位置用 chart 的 onMouseMove（activeTooltipIndex），按下／放開用外層 div 的 DOM 事件。
 */
function useDragZoom(labels: string[], onZoom?: (a: string, b: string) => void) {
  // 全部用 ref ＋ 直接改 DOM：拖曳、移動滑鼠時不重繪圖表（資料點多時重繪很慢）
  const hoverIdx = useRef<number | null>(null);
  const start = useRef<{ idx: number; x: number } | null>(null);
  const wrapEl = useRef<HTMLDivElement | null>(null);
  const boxEl = useRef<HTMLDivElement | null>(null);
  const labelsRef = useRef(labels);
  labelsRef.current = labels;
  const zoomRef = useRef(onZoom);
  zoomRef.current = onZoom;
  const idx = (e: ChartMouse) => {
    const i = e?.activeTooltipIndex;
    const n = typeof i === "number" ? i : i != null && i !== "" ? Number(i) : NaN;
    return Number.isFinite(n) ? n : null;
  };
  const xOf = (ev: ReactMouseEvent) => ev.clientX - (wrapEl.current?.getBoundingClientRect().left ?? 0);
  const draw = (x0: number, x1: number) => {
    const el = boxEl.current;
    if (!el) return;
    el.style.display = "block";
    el.style.left = `${Math.min(x0, x1)}px`;
    el.style.width = `${Math.abs(x1 - x0)}px`;
  };
  const hide = () => {
    if (boxEl.current) boxEl.current.style.display = "none";
    start.current = null;
  };
  return {
    /** 掛在 chart 上：只記下滑鼠指到第幾個點 */
    onMove: (e: ChartMouse) => {
      const i = idx(e);
      if (i != null) hoverIdx.current = i;
    },
    /** 掛在外層 div 上 */
    wrap: onZoom
      ? {
          ref: wrapEl,
          className: "zoomable",
          onMouseDown: (ev: ReactMouseEvent) => {
            if (ev.button !== 0 || hoverIdx.current == null) return;
            ev.preventDefault();
            const x = xOf(ev);
            start.current = { idx: hoverIdx.current, x };
            draw(x, x);
          },
          onMouseMove: (ev: ReactMouseEvent) => {
            if (start.current) draw(start.current.x, xOf(ev));
          },
          onMouseUp: () => {
            const a = start.current?.idx;
            const b = hoverIdx.current;
            hide();
            const L = labelsRef.current;
            if (a != null && b != null && Math.abs(a - b) >= 2) zoomRef.current?.(L[Math.min(a, b)], L[Math.max(a, b)]);
          },
          onMouseLeave: () => {
            hide();
            hoverIdx.current = null;
          },
        }
      : {},
    /** 拖曳時的選取框（疊在圖上的 div） */
    overlay: onZoom ? <div ref={boxEl} className="zoom-sel" aria-hidden /> : null,
  };
}

export interface PriceInstDatum {
  date: string;
  close: number | null;
  total: number | null; // 三大法人買賣超（張）
}

/** 滑鼠指到的收盤價：圓點、橫跨整張圖的水平虛線，左邊座標軸標出價格 */
function PriceCrosshair({ cx, cy, value }: { cx?: number; cy?: number; value?: unknown }) {
  const area = usePlotArea();
  if (cx == null || cy == null || !area || typeof value !== "number") return null;
  return (
    <g pointerEvents="none">
      <line x1={area.x} x2={area.x + area.width} y1={cy} y2={cy} stroke="var(--ink)" strokeOpacity={0.6} strokeWidth={1} strokeDasharray="4 4" />
      <rect x={area.x - 54} y={cy - 9} width={52} height={18} rx={3} fill="var(--ink)" />
      <text x={area.x - 28} y={cy + 4} textAnchor="middle" fontSize={11} fill="var(--surface)">
        {n2(value, value >= 1000 ? 0 : value >= 100 ? 1 : 2)}
      </text>
      <circle cx={cx} cy={cy} r={4} fill="var(--ink)" stroke="var(--surface)" strokeWidth={1.5} />
    </g>
  );
}

/** 收盤價走勢（線）＋ 三大法人買賣超（柱，紅買綠賣） */
export interface ChipMark {
  date: string;
  price: number;
  kind: "div" | "conf" | "sell" | "buy" | "bottom"; // 跌而法人未賣 / 法人買超確認 / 賣點 ▼（價格上方）/ 買點 ▲（價格下方）
  hollow?: boolean; // 空心（只是訊號、沒有實際進出）
  strict?: boolean; // 嚴格版用橘色
  color?: string; // 賣點：每個規則一種顏色
  stack?: number; // 賣點：同一天有幾個規則，往上疊
  rule?: string; // 賣點：規則 id（key 用）
}

/** 法人柱子最多畫幾根，超過就合併成每 N 日一根 */
const MAX_BARS = 260;

const PriceInstChartImpl = memo(function PriceInstChart({
  data,
  marks = [],
  onZoom,
}: {
  data: PriceInstDatum[];
  marks?: ChipMark[];
  onZoom?: (a: string, b: string) => void;
}) {
  const hasInst = useMemo(() => data.some((d) => d.total != null), [data]);
  // 法人買超、賣超分成兩個數列（各一種顏色），不用每根柱子一個 <Cell>。
  // 天數很多時（看「全部」）柱子比 1 像素還細，改成每 N 日合計一根，圖會快很多；
  // 提示框仍顯示當天的法人買賣超（由看不見的 total 線提供）
  const bucket = Math.max(1, Math.ceil(data.length / MAX_BARS));
  const rows = useMemo(() => {
    const out = data.map((d) => ({ ...d, buy: null as number | null, sell: null as number | null }));
    for (let i = 0; i < out.length; i += bucket) {
      let sum = 0;
      let any = false;
      for (let k = i; k < Math.min(i + bucket, out.length); k++)
        if (out[k].total != null) {
          sum += out[k].total as number;
          any = true;
        }
      if (!any) continue;
      if (sum >= 0) out[i].buy = sum;
      else out[i].sell = sum;
    }
    return out;
  }, [data, bucket]);
  const dates = useMemo(() => data.map((d) => d.date), [data]);
  const shown = useMemo(() => {
    const inRange = new Set(dates);
    return marks.filter((m) => inRange.has(m.date));
  }, [marks, dates]);
  const z = useDragZoom(dates, onZoom);
  return (
    <div style={{ width: "100%", height: "100%", position: "relative" }} {...z.wrap}>
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={rows} margin={{ top: 12, right: 8, bottom: 0, left: 8 }} onMouseMove={(e) => z.onMove(e as ChartMouse)}>
        <CartesianGrid vertical={false} stroke="var(--line-soft)" />
        <XAxis
          dataKey="date"
          tick={axis}
          tickLine={false}
          axisLine={{ stroke: "var(--line)" }}
          minTickGap={40}
          tickFormatter={(d: string) => d.slice(5).replace("-", "/")}
        />
        <YAxis yAxisId="p" tick={axis} tickLine={false} axisLine={false} width={56} domain={["auto", "auto"]}
          tickFormatter={(v: number) => n2(v, v >= 100 ? 0 : 1)} />
        {hasInst && (
          <YAxis yAxisId="i" orientation="right" tick={axis} tickLine={false} axisLine={false} width={56}
            tickFormatter={(v: number) => n2(v, 0)} />
        )}
        {hasInst && <ReferenceLine yAxisId="i" y={0} stroke="var(--line)" />}
        <Tooltip
          {...tooltipStyle}
          labelFormatter={(d) => String(d)}
          formatter={(v, name) => (name === "close" ? [`${n2(v)} 元`, "收盤價"] : [`${n2(v, 0)} 張`, "三大法人"])}
        />
        {hasInst && (
          <Bar yAxisId="i" dataKey="buy" stackId="inst" maxBarSize={6} fill="var(--up)" fillOpacity={0.55} isAnimationActive={false} activeBar={false} tooltipType="none" />
        )}
        {hasInst && (
          <Bar yAxisId="i" dataKey="sell" stackId="inst" maxBarSize={6} fill="var(--down)" fillOpacity={0.55} isAnimationActive={false} activeBar={false} tooltipType="none" />
        )}
        {hasInst && (
          <Line yAxisId="i" dataKey="total" stroke="none" dot={false} activeDot={false} isAnimationActive={false} legendType="none" />
        )}
        <Line yAxisId="p" dataKey="close" stroke="var(--ink)" strokeWidth={1.5} dot={false}
          activeDot={(p: { cx?: number; cy?: number; value?: unknown }) => <PriceCrosshair cx={p.cx} cy={p.cy} value={p.value} />} connectNulls type="linear" isAnimationActive={false} />
        {shown.map((m) =>
            m.kind === "bottom" ? (
              // 落底訊號：價格下方的綠色菱形
              <ReferenceDot
                key={`bottom-${m.date}`}
                yAxisId="p"
                x={m.date}
                y={m.price}
                ifOverflow="extendDomain"
                shape={(p: { cx?: number; cy?: number }) => {
                  const cx = p.cx ?? 0;
                  const cy = (p.cy ?? 0) + 14;
                  return <path d={`M${cx},${cy - 7} L${cx + 7},${cy} L${cx},${cy + 7} L${cx - 7},${cy} Z`} fill="#2b8a3e" stroke="var(--surface)" strokeWidth={1.5} />;
                }}
              />
            ) : m.kind === "buy" ? (
              // 買點：價格下方的正三角形
              <ReferenceDot
                key={`buy-${m.rule ?? ""}-${m.date}`}
                yAxisId="p"
                x={m.date}
                y={m.price}
                ifOverflow="extendDomain"
                shape={(p: { cx?: number; cy?: number }) => {
                  const cx = p.cx ?? 0;
                  const cy = (p.cy ?? 0) + (m.stack ?? 0) * 13;
                  const c = m.color ?? "#c92a2a";
                  return (
                    <path
                      d={`M${cx - 7},${cy + 18} L${cx + 7},${cy + 18} L${cx},${cy + 6} Z`}
                      fill={m.hollow ? "var(--surface)" : c}
                      stroke={m.hollow ? c : "var(--surface)"}
                      strokeWidth={m.hollow ? 1.5 : 1}
                    />
                  );
                }}
              />
            ) : m.kind === "sell" ? (
              // 賣點：價格上方的倒三角形
              <ReferenceDot
                key={`sell-${m.rule ?? ""}-${m.date}`}
                yAxisId="p"
                x={m.date}
                y={m.price}
                ifOverflow="extendDomain"
                shape={(p: { cx?: number; cy?: number }) => {
                  const cx = p.cx ?? 0;
                  const cy = (p.cy ?? 0) - (m.stack ?? 0) * 13;
                  return (
                    <path
                      d={`M${cx - 7},${cy - 18} L${cx + 7},${cy - 18} L${cx},${cy - 6} Z`}
                      fill={m.hollow ? "var(--surface)" : (m.color ?? "var(--alert-high)")}
                      stroke={m.hollow ? (m.color ?? "var(--alert-high)") : "var(--surface)"}
                      strokeWidth={m.hollow ? 1.5 : 1}
                    />
                  );
                }}
              />
            ) : (
            <ReferenceDot
              key={`${m.kind}-${m.date}`}
              yAxisId="p"
              x={m.date}
              y={m.price}
              r={m.kind === "div" ? 7 : 5}
              fill={m.kind === "div" ? "none" : m.strict ? "var(--eps)" : "var(--focus)"}
              stroke={m.strict ? "var(--eps)" : "var(--focus)"}
              strokeWidth={2}
              ifOverflow="extendDomain"
            />
            ),
          )}
      </ComposedChart>
    </ResponsiveContainer>
    {hasInst && bucket > 1 && <span className="chart-note">法人柱 = 每 {bucket} 日合計（縮小範圍可看每日）</span>}
    {z.overlay}
    </div>
  );
});

export interface YoyPoint {
  label: string; // 2026/09
  short: string; // 9月
  yoy: number | null;
}

const yoyColor = (tone: "market" | "risk", v: number | null) =>
  (v ?? 0) >= 0 ? (tone === "risk" ? "var(--muted)" : "var(--up)") : tone === "risk" ? "var(--alert-mid)" : "var(--down)";

/** 近 12 個月營收年增率小圖：最新一個月實心，其餘半透明。tone="risk" 時成長用灰、衰退用警示黃 */
function YoySparkImpl({ data, tone = "market" }: { data: YoyPoint[]; tone?: "market" | "risk" }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 2, right: 0, bottom: 0, left: 0 }} barCategoryGap={1}>
        <XAxis dataKey="label" hide />
        <ReferenceLine y={0} stroke="var(--line)" />
        {/* 小圖不放浮動提示框（會擋住旁邊內容）；數值寫在圖旁，點開看完整圖 */}
        <Bar dataKey="yoy" isAnimationActive={false} maxBarSize={9}>
          {data.map((d, i) => (
            <Cell key={i} fill={yoyColor(tone, d.yoy)} fillOpacity={i === data.length - 1 ? 1 : 0.35} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

/**
 * 展開後的完整版：有月份與百分比刻度。
 * 不用浮動提示框（會擋住長條與旁邊資料），改成把指到的月份數值寫在標題列。
 */
function YoyBarsImpl({ data, title, tone = "risk" }: { data: YoyPoint[]; title: string; tone?: "market" | "risk" }) {
  const lastIdx = data.length - 1;
  const [active, setActive] = useState<number | null>(null);
  const shown = data[active ?? lastIdx];
  const fmt = (v: number | null) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(1)}%`);
  return (
    <figure className="ab-chart">
      <figcaption>
        <span>{title}</span>
        <span className="ab-readout" aria-live="polite">
          {shown ? (
            <>
              {shown.label}
              {active == null || active === lastIdx ? "（最新）" : ""}：
              <b className={`num ${(shown.yoy ?? 0) < 0 ? "st-mid" : ""}`}>{fmt(shown.yoy)}</b>
            </>
          ) : null}
        </span>
      </figcaption>
      <div className="ab-chart-box" onMouseLeave={() => setActive(null)}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            margin={{ top: 8, right: 4, bottom: 0, left: 0 }}
            onMouseMove={(s) => {
              const i = Number(s?.activeTooltipIndex);
              setActive(Number.isFinite(i) && i >= 0 ? i : null);
            }}
            onMouseLeave={() => setActive(null)}
            onClick={(s) => {
              const i = Number(s?.activeTooltipIndex);
              if (Number.isFinite(i) && i >= 0) setActive(i);
            }}
          >
            <CartesianGrid vertical={false} stroke="var(--line-soft)" />
            {/* 寬度不夠時自動隔月顯示，避免「10月11月12月」擠在一起；完整日期看標題列 */}
            <XAxis dataKey="short" tick={axis} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={6} />
            <YAxis tick={axis} tickLine={false} axisLine={false} width={44} tickFormatter={(v: number) => `${Math.round(v)}%`} />
            <ReferenceLine y={0} stroke="var(--muted)" />
            {/* 只用來追蹤滑鼠位置，不顯示任何浮動框 */}
            <Tooltip content={() => null} cursor={{ fill: "var(--line-soft)" }} />
            <Bar dataKey="yoy" isAnimationActive={false} maxBarSize={22} radius={[2, 2, 0, 0]}>
              {data.map((d, i) => (
                <Cell
                  key={i}
                  fill={yoyColor(tone, d.yoy)}
                  fillOpacity={i === (active ?? lastIdx) ? 1 : i === lastIdx ? 0.75 : 0.35}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

export interface EquityDatum {
  date: string;
  strategy: number;
  benchmark: number | null;
  market: number | null;
}

/** 回測累積報酬：策略 vs 0050 vs 全市場平均 */
const EquityChartImpl = memo(function EquityChart({
  data,
  benchmarkName,
  onZoom,
  onHover,
}: {
  data: EquityDatum[];
  benchmarkName: string | null;
  onZoom?: (a: string, b: string) => void;
  /** 有給就不顯示浮動提示框，改由外層顯示指到的那一點 */
  onHover?: (i: number | null) => void;
}) {
  const z = useDragZoom(data.map((d) => String(d.date)), onZoom);
  return (
    <div style={{ width: "100%", height: "100%", position: "relative" }} {...z.wrap}>
    <ResponsiveContainer width="100%" height="100%">
      <LineChart
        data={data}
        margin={{ top: 12, right: 8, bottom: 0, left: 8 }}
        onMouseMove={(e) => {
          z.onMove(e as ChartMouse);
          if (onHover) {
            const i = e?.activeTooltipIndex;
            onHover(i == null ? null : Number(i));
          }
        }}
        onMouseLeave={() => onHover?.(null)}
      >
        <CartesianGrid vertical={false} stroke="var(--line-soft)" />
        <XAxis dataKey="date" tick={axis} tickLine={false} axisLine={{ stroke: "var(--line)" }} minTickGap={30}
          tickFormatter={(d: string) => d.slice(2).replace(/-/g, "/")} />
        <YAxis tick={axis} tickLine={false} axisLine={false} width={48} tickFormatter={(v: number) => `${Math.round(v)}%`} />
        <ReferenceLine y={0} stroke="var(--line)" />
        {onHover ? (
          <Tooltip content={() => null} cursor={{ stroke: "var(--line)" }} />
        ) : (
        <Tooltip
            {...tooltipStyle}
            cursor={{ stroke: "var(--line)" }}
            formatter={(v, name) => [
              `${n2(v)}%`,
              name === "strategy" ? "策略" : name === "benchmark" ? (benchmarkName ?? "大盤") : "全市場平均",
            ]}
          />
        )}
        <Line dataKey="strategy" stroke="var(--rev)" strokeWidth={2.25} dot={{ r: 2.5 }} isAnimationActive={false} />
        {benchmarkName && (
          <Line dataKey="benchmark" stroke="var(--muted)" strokeWidth={1.5} dot={false} isAnimationActive={false} />
        )}
        <Line dataKey="market" stroke="var(--muted)" strokeWidth={1.25} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
    {z.overlay}
    </div>
  );
});

export interface EpsCompareDatum {
  label: string;
  cur: number | null;
  prev: number | null;
}

/** 今年 vs 去年 單季 EPS 並排長條 */
function EpsCompareChartImpl({ data, year }: { data: EpsCompareDatum[]; year: number }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={data} margin={{ top: 12, right: 8, bottom: 0, left: 8 }} barGap={4}>
        <CartesianGrid vertical={false} stroke="var(--line-soft)" />
        <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={{ stroke: "var(--line)" }} />
        <YAxis tick={axis} tickLine={false} axisLine={false} width={44} />
        <ReferenceLine y={0} stroke="var(--line)" />
        <Tooltip
          {...tooltipStyle}
          formatter={(v, name) => [`${n2(v)} 元`, name === "cur" ? `${year} 年` : `${year - 1} 年`]}
        />
        <Bar dataKey="prev" fill="var(--muted)" fillOpacity={0.45} radius={[2, 2, 0, 0]} maxBarSize={32} />
        <Bar dataKey="cur" fill="var(--eps)" radius={[2, 2, 0, 0]} maxBarSize={32} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

function MarginChartImpl({ data }: { data: QuarterDatum[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ top: 12, right: 8, bottom: 0, left: 8 }}>
        <CartesianGrid vertical={false} stroke="var(--line-soft)" />
        <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={{ stroke: "var(--line)" }} minTickGap={8} />
        <YAxis tick={axis} tickLine={false} axisLine={false} width={44} tickFormatter={(v: number) => `${v}%`} />
        <Tooltip
          {...tooltipStyle}
          cursor={{ stroke: "var(--line)" }}
          formatter={(v, name) => [`${n2(v)}%`, name === "gross_margin" ? "毛利率" : "營益率"]}
        />
        <Line dataKey="gross_margin" stroke="var(--margin)" strokeWidth={2} dot={{ r: 2.5 }} connectNulls />
        <Line dataKey="operating_margin" stroke="var(--muted)" strokeWidth={1.5} strokeDasharray="4 3" dot={false} connectNulls />
      </LineChart>
    </ResponsiveContainer>
  );
}

export interface CurveLine {
  key: string;
  label: string;
  color: string;
  dashed?: boolean;
  active?: boolean; // 目前選的策略：粗線
}

/**
 * 策略報酬曲線（%）：每個策略一條線，目前選的加粗。
 * 不放浮動提示框，滑鼠指到的日期數值由外層用 onHover 顯示。
 */
const StrategyEquityChartImpl = memo(function StrategyEquityChart({
  data,
  lines,
  onHover,
  onZoom,
}: {
  data: { date: string; [k: string]: number | string | null }[];
  lines: CurveLine[];
  onHover?: (i: number | null) => void;
  onZoom?: (a: string, b: string) => void;
}) {
  const z = useDragZoom(data.map((d) => String(d.date)), onZoom);
  return (
    <div style={{ width: "100%", height: "100%", position: "relative" }} {...z.wrap}>
    <ResponsiveContainer width="100%" height="100%">
      <LineChart
        data={data}
        margin={{ top: 12, right: 8, bottom: 0, left: 8 }}
        onMouseMove={(st) => {
          z.onMove(st as ChartMouse);
          onHover?.(typeof st?.activeTooltipIndex === "number" ? st.activeTooltipIndex : st?.activeTooltipIndex != null ? Number(st.activeTooltipIndex) : null);
        }}
        onMouseLeave={() => onHover?.(null)}
      >
        <CartesianGrid vertical={false} stroke="var(--line-soft)" />
        <XAxis dataKey="date" tick={axis} tickLine={false} axisLine={{ stroke: "var(--line)" }} minTickGap={40}
          tickFormatter={(d: string) => d.slice(2, 7).replace("-", "/")} />
        <YAxis tick={axis} tickLine={false} axisLine={false} width={48} tickFormatter={(v: number) => `${Math.round(v)}%`} />
        <ReferenceLine y={0} stroke="var(--line)" />
        <Tooltip content={() => null} cursor={{ stroke: "var(--line)" }} />
        {/* 先畫非選取的，選取的最後畫在最上層 */}
        {[...lines]
          .sort((a, b) => Number(!!a.active) - Number(!!b.active))
          .map((l) => (
            <Line
              key={l.key}
              dataKey={l.key}
              stroke={l.color}
              strokeWidth={l.active ? 2.75 : 1.5}
              strokeOpacity={l.active || l.dashed ? 1 : 0.55}
              strokeDasharray={l.dashed ? "4 3" : undefined}
              dot={false}
              isAnimationActive={false}
              connectNulls
            />
          ))}
      </LineChart>
    </ResponsiveContainer>
    {z.overlay}
    </div>
  );
});

// ---------- 三大法人走向 ----------

export interface InstFlowDatum {
  date: string;
  close: number | null;
  foreign: number | null; // 張（每日或累積，依 mode）
  trust: number | null;
  dealer: number | null;
}

export const INST_COLORS = { foreign: "var(--rev)", trust: "var(--eps)", dealer: "#0b7285" } as const;
const INST_NAME: Record<string, string> = { foreign: "外資", trust: "投信", dealer: "自營商", close: "收盤價" };

/** mode = daily：每日買賣超（三色柱）；cum：區間累積買賣超（三條線）。右軸是收盤價 */
const InstFlowChartImpl = memo(function InstFlowChart({ data, mode }: { data: InstFlowDatum[]; mode: "daily" | "cum" }) {
  const few = data.length <= 25;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={data} margin={{ top: 12, right: 8, bottom: 0, left: 8 }} barGap={1} barCategoryGap={few ? "18%" : "8%"}>
        <CartesianGrid vertical={false} stroke="var(--line-soft)" />
        <XAxis dataKey="date" tick={axis} tickLine={false} axisLine={{ stroke: "var(--line)" }} minTickGap={few ? 4 : 36}
          tickFormatter={(d: string) => d.slice(5).replace("-", "/")} />
        <YAxis yAxisId="i" tick={axis} tickLine={false} axisLine={false} width={64} tickFormatter={(v: number) => n2(v, 0)} />
        <YAxis yAxisId="p" orientation="right" tick={axis} tickLine={false} axisLine={false} width={52} domain={["auto", "auto"]}
          tickFormatter={(v: number) => n2(v, v >= 100 ? 0 : 1)} />
        <ReferenceLine yAxisId="i" y={0} stroke="var(--muted)" strokeOpacity={0.5} />
        <Tooltip
          {...tooltipStyle}
          labelFormatter={(d) => String(d)}
          formatter={(v, name) => (name === "close" ? [`${n2(v)} 元`, "收盤價"] : [`${n2(v, 0)} 張`, `${INST_NAME[String(name)] ?? name}${mode === "cum" ? "（累積）" : ""}`])}
        />
        {mode === "daily"
          ? (["foreign", "trust", "dealer"] as const).map((k) => (
              <Bar key={k} yAxisId="i" dataKey={k} fill={INST_COLORS[k]} fillOpacity={0.85} maxBarSize={18} isAnimationActive={false} />
            ))
          : (["foreign", "trust", "dealer"] as const).map((k) => (
              <Line key={k} yAxisId="i" dataKey={k} stroke={INST_COLORS[k]} strokeWidth={2} dot={few ? { r: 2.5 } : false} activeDot={{ r: 4 }}
                connectNulls type="linear" isAnimationActive={false} />
            ))}
        <Line yAxisId="p" dataKey="close" stroke="var(--ink)" strokeOpacity={0.55} strokeDasharray="4 3" strokeWidth={1.5} dot={false}
          activeDot={{ r: 3 }} connectNulls type="linear" isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
});

/** 營業現金流、自由現金流（柱）和稅後淨利（線），同一個單位：億元 */
function CashFlowChartImpl({ data, hasFcf }: { data: { label: string; cfo: number | null; fcf: number | null; net: number | null }[]; hasFcf: boolean }) {
  const NAME: Record<string, string> = { cfo: "營業現金流", fcf: "自由現金流", net: "稅後淨利" };
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={data} margin={{ top: 12, right: 8, bottom: 0, left: 8 }} barGap={2}>
        <CartesianGrid vertical={false} stroke="var(--line-soft)" />
        <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={{ stroke: "var(--line)" }} minTickGap={8} />
        <YAxis tick={axis} tickLine={false} axisLine={false} width={52} tickFormatter={(v: number) => n2(v, Math.abs(v) < 10 && v !== 0 ? 1 : 0)} />
        <ReferenceLine y={0} stroke="var(--muted)" strokeOpacity={0.6} />
        <Tooltip {...tooltipStyle} formatter={(v, name) => [`${n2(v)} 億`, NAME[String(name)] ?? name]} />
        <Bar dataKey="cfo" fill="var(--rev)" radius={[2, 2, 0, 0]} maxBarSize={20} isAnimationActive={false} />
        {hasFcf && <Bar dataKey="fcf" fill="var(--eps)" radius={[2, 2, 0, 0]} maxBarSize={20} isAnimationActive={false} />}
        <Line dataKey="net" stroke="var(--ink)" strokeWidth={2} dot={{ r: 3, fill: "var(--ink)", stroke: "var(--surface)", strokeWidth: 1.5 }} type="linear" connectNulls isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

/** 存貨、應收、應付天數 */
function TurnoverChartImpl({ data }: { data: { label: string; dio: number | null; dso: number | null; dpo: number | null }[] }) {
  const LINES = [["dio", "存貨", "var(--rev)"], ["dso", "應收", "var(--eps)"], ["dpo", "應付", "var(--margin)"]] as const;
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ top: 12, right: 16, bottom: 0, left: 8 }}>
        <CartesianGrid vertical={false} stroke="var(--line-soft)" />
        <XAxis dataKey="label" tick={axis} tickLine={false} axisLine={{ stroke: "var(--line)" }} minTickGap={8} />
        <YAxis tick={axis} tickLine={false} axisLine={false} width={44} />
        <Tooltip {...tooltipStyle} cursor={{ stroke: "var(--line)" }} formatter={(v, name) => [`${n2(v, 0)} 天`, `${LINES.find((l) => l[0] === name)?.[1] ?? name}天數`]} />
        {LINES.map(([k, , c]) => (
          <Line key={k} dataKey={k} stroke={c} strokeWidth={2} dot={{ r: 3, fill: c, stroke: "var(--surface)", strokeWidth: 1.5 }} activeDot={{ r: 5 }} type="linear" connectNulls isAnimationActive={false} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

// ---------- 圖表延後掛載 ----------
// 圖表（recharts）是頁面上最花時間的部分。先把頁面文字、表格畫出來，
// 圖表等捲到附近（前後 300px）才真的畫；畫面一開就看得到的圖也會晚一拍才畫，讓頁面先能操作。

function LazyMount({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [show, setShow] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setShow(true);
      return;
    }
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) {
          setShow(true);
          io.disconnect();
        }
      },
      { rootMargin: "300px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    // 用 span（display:block）：小圖會放在 <span> 裡，div 會是不合法的巢狀
    <span ref={ref} className={show ? undefined : "chart-wait"} style={{ display: "block", width: "100%", height: "100%" }}>
      {show ? children : null}
    </span>
  );
}

function lazyChart<P extends object>(C: ComponentType<P>) {
  const W = (props: P) => (
    <LazyMount>
      <C {...props} />
    </LazyMount>
  );
  W.displayName = `Lazy(${C.displayName ?? C.name ?? "Chart"})`;
  return W;
}

export const RevenueChart = lazyChart(RevenueChartImpl);
export const EpsChart = lazyChart(EpsChartImpl);
export const YoySpark = lazyChart(YoySparkImpl);
export const YoyBars = YoyBarsImpl; // 展開後才出現的大圖，不用延後
export const EpsCompareChart = lazyChart(EpsCompareChartImpl);
export const MarginChart = lazyChart(MarginChartImpl);
export const PriceInstChart = lazyChart(PriceInstChartImpl);
export const EquityChart = lazyChart(EquityChartImpl);
export const StrategyEquityChart = lazyChart(StrategyEquityChartImpl);
export const InstFlowChart = lazyChart(InstFlowChartImpl);
export const CashFlowChart = lazyChart(CashFlowChartImpl);
export const TurnoverChart = lazyChart(TurnoverChartImpl);
