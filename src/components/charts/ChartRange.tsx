"use client";

/**
 * 圖表時間範圍：快速按鈕（1 月／3 月／6 月／1 年／全部）＋起訖日期。
 * range 是 dates 的索引 [起, 迄]（含）。在圖上拖曳一段也會改變範圍。
 */
/** 依日曆月份往回推（資料點可能是每日，也可能是每月一點） */
const PRESETS: { label: string; months: number | null }[] = [
  { label: "1 月", months: 1 },
  { label: "3 月", months: 3 },
  { label: "6 月", months: 6 },
  { label: "1 年", months: 12 },
  { label: "全部", months: null },
];

function monthsBefore(d: string, m: number) {
  const t = new Date(`${d}T00:00:00`);
  t.setMonth(t.getMonth() - m);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
}

/** 找到 >= d 的第一個索引（迄日用 <= d 的最後一個） */
export function indexOfDate(dates: string[], d: string, side: "start" | "end") {
  if (side === "start") {
    const i = dates.findIndex((x) => x >= d);
    return i < 0 ? dates.length - 1 : i;
  }
  for (let i = dates.length - 1; i >= 0; i--) if (dates[i] <= d) return i;
  return 0;
}

export default function ChartRange({
  dates,
  range,
  onChange,
}: {
  dates: string[];
  range: [number, number];
  onChange: (r: [number, number]) => void;
}) {
  if (dates.length < 2) return null;
  const last = dates.length - 1;
  // 換股票、資料長度改變的那一次重繪，range 可能還是舊的：夾在範圍內，日期欄位才不會拿到 undefined
  const e = Math.min(Math.max(range[1], 1), last);
  const s = Math.min(Math.max(range[0], 0), e - 1);
  const full = s === 0 && e === last;
  // 每個按鈕對應的起點索引；資料不夠長（起點早於第一筆）的按鈕停用
  const startOf = (m: number) => {
    const d = monthsBefore(dates[last], m);
    return d <= dates[0] ? null : Math.min(indexOfDate(dates, d, "start"), last - 1);
  };
  const activePreset = full
    ? PRESETS.at(-1)
    : PRESETS.find((p) => p.months != null && e === last && s === startOf(p.months));
  return (
    <div className="chart-range" role="group" aria-label="圖表時間範圍">
      <div className="seg">
        {PRESETS.map((p) => (
          <button
            key={p.label}
            type="button"
            aria-pressed={activePreset === p}
            disabled={p.months != null && startOf(p.months) == null}
            onClick={() => onChange(p.months == null ? [0, last] : [startOf(p.months) ?? 0, last])}
          >
            {p.label}
          </button>
        ))}
      </div>
      <label>
        <input
          type="date"
          value={dates[s] ?? ""}
          min={dates[0]}
          max={dates[e]}
          onChange={(ev) => ev.target.value && onChange([Math.min(indexOfDate(dates, ev.target.value, "start"), e - 1), e])}
          aria-label="起始日"
        />
      </label>
      <span className="muted">～</span>
      <label>
        <input
          type="date"
          value={dates[e] ?? ""}
          min={dates[s]}
          max={dates[last]}
          onChange={(ev) => ev.target.value && onChange([s, Math.max(indexOfDate(dates, ev.target.value, "end"), s + 1)])}
          aria-label="結束日"
        />
      </label>
      {!full && (
        <button type="button" className="link-btn" onClick={() => onChange([0, last])}>
          重設
        </button>
      )}
      <span className="chart-range-hint muted">在圖上拖曳一段可放大</span>
    </div>
  );
}
