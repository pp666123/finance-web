"use client";

import Link from "@/components/ui/Link";
import { useEffect, useMemo, useState } from "react";
import type { BacktestResult, FieldDef, Op, Pick, SavedStrategy, Strategy } from "@/lib/strategy/factorBacktest";
import { fmtNum, fmtPct, trendClass } from "@/lib/format";
import ChartRange, { indexOfDate } from "@/components/charts/ChartRange";
import { EquityChart } from "@/components/charts/Charts";
import Info from "@/components/ui/Info";

const OPS: Op[] = [">=", ">", "<=", "<", "="];
const REBALANCE: { v: Strategy["rebalance"]; label: string }[] = [
  { v: "monthly", label: "每月（11 日後第一個交易日，月營收公布後）" },
  { v: "biweekly", label: "每兩週（每 10 個交易日）" },
  { v: "weekly", label: "每週（每 5 個交易日）" },
];

const TEMPLATES: { name: string; s: Strategy }[] = [
  {
    name: "營收成長＋本益比合理",
    s: {
      filters: [
        { field: "avg_value_20d", op: ">=", value: 0.5 },
        { field: "rev_3m_yoy", op: ">", value: 20 },
        { field: "rev_yoy_streak", op: ">=", value: 3 },
        { field: "pe", op: "<", value: 20 },
        { field: "non_op_ratio", op: "<", value: 30 },
      ],
      sort: { field: "pe", dir: "asc" },
      top: 10,
      rebalance: "monthly",
    },
  },
  {
    name: "投信認養",
    s: {
      filters: [
        { field: "avg_value_20d", op: ">=", value: 1 },
        { field: "trust_buy_days_10", op: ">=", value: 6 },
        { field: "trust_20d_ratio", op: ">", value: 2 },
      ],
      sort: { field: "trust_20d_ratio", dir: "desc" },
      top: 10,
      rebalance: "weekly",
    },
  },
  {
    name: "強勢股＋法人買",
    s: {
      filters: [
        { field: "avg_value_20d", op: ">=", value: 1 },
        { field: "from_high", op: ">=", value: -5 },
        { field: "above_ma60", op: "=", value: 1 },
        { field: "foreign_20d_ratio", op: ">", value: 0 },
      ],
      sort: { field: "ret_60d", dir: "desc" },
      top: 10,
      rebalance: "biweekly",
    },
  },
];

const blank = (): Strategy => ({
  filters: [{ field: "avg_value_20d", op: ">=", value: 0.5 }],
  sort: { field: "rev_yoy", dir: "desc" },
  top: 10,
  rebalance: "monthly",
});

/** 從網址參數 ?s=（AI 助理產生的連結）讀策略 */
function fromParam(): Strategy | null {
  try {
    const s = new URLSearchParams(window.location.search).get("s");
    return s ? (JSON.parse(decodeURIComponent(escape(atob(s)))) as Strategy) : null;
  } catch {
    return null;
  }
}

export default function FactorLab({ fields, initialSaved }: { fields: FieldDef[]; initialSaved: SavedStrategy[] }) {
  const [saved, setSaved] = useState(initialSaved);
  const [id, setId] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [s, setS] = useState<Strategy>(blank);
  const [busy, setBusy] = useState<null | "run" | "save">(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [result, setResult] = useState<BacktestResult | null>(null);
  const [current, setCurrent] = useState<{ date: string | null; picks: Pick[] } | null>(null);
  // 報酬曲線縮放（索引），新的回測結果回到全部
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  useEffect(() => {
    setZoom(null);
  }, [result]);

  const label = useMemo(() => Object.fromEntries(fields.map((f) => [f.key, f])), [fields]);
  const groups = useMemo(() => [...new Set(fields.map((f) => f.group))], [fields]);

  useEffect(() => {
    const p = fromParam();
    if (p) {
      setS({ ...blank(), ...p });
      setName(p.name ?? "");
    }
  }, []);

  const load = (st: Strategy, n: string, sid: number | null) => {
    setS(st);
    setName(n);
    setId(sid);
    setResult(null);
    setCurrent(null);
    setError(null);
    setMsg(null);
  };

  const run = async () => {
    setBusy("run");
    setError(null);
    setMsg(null);
    try {
      const res = await fetch("/api/backtest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ strategy: s }),
      });
      const data = (await res.json()) as { result?: BacktestResult; current?: { date: string | null; picks: Pick[] }; error?: string };
      if (data.error) setError(data.error);
      else {
        setResult(data.result!);
        setCurrent(data.current!);
      }
    } catch (e) {
      setError(`無法連線到伺服器：${e instanceof Error ? e.message : e}`);
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (!name.trim()) {
      setError("請先輸入策略名稱");
      return;
    }
    setBusy("save");
    setError(null);
    try {
      const res = await fetch("/api/strategies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, strategy: s, id }),
      });
      const data = (await res.json()) as { id?: number; list?: SavedStrategy[]; error?: string };
      if (data.error) setError(data.error);
      else {
        setId(data.id!);
        setSaved(data.list!);
        setMsg(`已儲存「${name}」`);
      }
    } finally {
      setBusy(null);
    }
  };

  const remove = async (sid: number) => {
    const res = await fetch(`/api/strategies?id=${sid}`, { method: "DELETE" });
    const data = (await res.json()) as { list?: SavedStrategy[] };
    setSaved(data.list ?? []);
    if (sid === id) load(blank(), "", null);
  };

  const setFilter = (i: number, patch: Partial<Strategy["filters"][number]>) =>
    setS((x) => ({ ...x, filters: x.filters.map((f, n) => (n === i ? { ...f, ...patch } : f)) }));

  const FieldSelect = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {groups.map((g) => (
        <optgroup key={g} label={g}>
          {fields
            .filter((f) => f.group === g)
            .map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}（{f.unit}）
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  );

  const shownFields = [...new Set([...s.filters.map((f) => f.field), s.sort.field])].filter((k) => k !== "close");

  return (
    <div className="lab">
      <aside className="panel lab-side">
        <div className="panel-head">
          <h2>我的策略</h2>
          <button type="button" className="btn btn-inline" onClick={() => load(blank(), "", null)}>
            新策略
          </button>
        </div>
        <ul className="lab-list">
          {saved.length === 0 && <li className="muted">還沒有儲存的策略。</li>}
          {saved.map((x) => (
            <li key={x.id} className={x.id === id ? "on" : ""}>
              <button type="button" onClick={() => load(x.strategy, x.name, x.id)}>
                {x.name}
              </button>
              <button type="button" className="hold-remove" aria-label={`刪除 ${x.name}`} onClick={() => remove(x.id)}>
                ×
              </button>
            </li>
          ))}
        </ul>
        <div className="panel-body">
          <p className="hint" style={{ marginTop: 0 }}>從範本開始：</p>
          <div className="agent-examples" style={{ padding: 0 }}>
            {TEMPLATES.map((t) => (
              <button key={t.name} type="button" onClick={() => load(t.s, t.name, null)}>
                {t.name}
              </button>
            ))}
          </div>
        </div>
      </aside>

      <div>
        <section className="panel section">
          <div className="panel-head">
            <h2>
              策略條件
              <Info
                label="回測方式"
                text="每個換股日只用當天已公布的資料（月營收 11 日後才用、季報過法定期限才用），以收盤價等權重買進前 N 檔，持有到下一個換股日。每次換股依換手比例扣 0.585% 交易成本。過去績效不代表未來。"
              />
            </h2>
            <input className="lab-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="策略名稱" aria-label="策略名稱" />
          </div>
          <div className="panel-body lab-form">
            {s.filters.map((f, i) => (
              <div key={i} className="lab-row">
                <FieldSelect value={f.field} onChange={(v) => setFilter(i, { field: v })} />
                <select value={f.op} onChange={(e) => setFilter(i, { op: e.target.value as Op })} aria-label="比較">
                  {OPS.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
                <input
                  type="number"
                  step="any"
                  value={Number.isFinite(f.value) ? f.value : ""}
                  onChange={(e) => setFilter(i, { value: Number(e.target.value) })}
                  aria-label="數值"
                />
                <span className="muted unit">{label[f.field]?.unit}</span>
                <button
                  type="button"
                  className="hold-remove"
                  aria-label="移除條件"
                  onClick={() => setS((x) => ({ ...x, filters: x.filters.filter((_, n) => n !== i) }))}
                >
                  ×
                </button>
              </div>
            ))}
            <button
              type="button"
              className="link-add"
              onClick={() => setS((x) => ({ ...x, filters: [...x.filters, { field: "rev_yoy", op: ">", value: 0 }] }))}
            >
              ＋ 加條件
            </button>

            <div className="lab-row lab-settings">
              <label>
                排序
                <FieldSelect value={s.sort.field} onChange={(v) => setS((x) => ({ ...x, sort: { ...x.sort, field: v } }))} />
                <select
                  value={s.sort.dir}
                  onChange={(e) => setS((x) => ({ ...x, sort: { ...x.sort, dir: e.target.value as "asc" | "desc" } }))}
                  aria-label="排序方向"
                >
                  <option value="desc">由大到小</option>
                  <option value="asc">由小到大</option>
                </select>
              </label>
              <label>
                取前
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={s.top}
                  onChange={(e) => setS((x) => ({ ...x, top: Number(e.target.value) }))}
                  style={{ width: 64 }}
                />
                檔
              </label>
              <label>
                換股
                <select value={s.rebalance} onChange={(e) => setS((x) => ({ ...x, rebalance: e.target.value as Strategy["rebalance"] }))}>
                  {REBALANCE.map((r) => (
                    <option key={r.v} value={r.v}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                期間
                <input
                  type="date"
                  value={s.start ?? ""}
                  max={s.end || undefined}
                  onChange={(e) => setS((x) => ({ ...x, start: e.target.value || undefined }))}
                  aria-label="回測起始日"
                />
                ～
                <input
                  type="date"
                  value={s.end ?? ""}
                  min={s.start || undefined}
                  onChange={(e) => setS((x) => ({ ...x, end: e.target.value || undefined }))}
                  aria-label="回測結束日"
                />
                {(s.start || s.end) && (
                  <button type="button" className="link-btn" onClick={() => setS((x) => ({ ...x, start: undefined, end: undefined }))}>
                    全部
                  </button>
                )}
              </label>
            </div>
            <p className="muted lab-hint">期間留空 = 用全部資料（前 60 個交易日保留給動能等指標計算）。</p>

            <div className="lab-actions">
              <button type="button" className="btn btn-primary" onClick={run} disabled={!!busy}>
                {busy === "run" ? (
                  <>
                    <span className="spinner" aria-hidden />
                    回測中
                  </>
                ) : (
                  "回測"
                )}
              </button>
              <button type="button" className="btn" onClick={save} disabled={!!busy}>
                {id ? "更新策略" : "儲存策略"}
              </button>
              {msg && <span className="muted">{msg}</span>}
            </div>
            {error && <p className="notice">{error}</p>}
          </div>
        </section>

        {result && (
          <>
            <section className="panel section">
              <div className="panel-head">
                <h2>回測結果</h2>
                <span className="sub">
                  {result.periods[0]?.start} ～ {result.periods.at(-1)?.end}，{result.stats.periods} 期，平均每期{" "}
                  {result.stats.avgPicks.toFixed(1)} 檔
                </span>
                <div className="legend">
                  <span><i style={{ background: "var(--rev)", height: 3 }} />策略</span>
                  {result.benchmarkName && <span><i style={{ background: "var(--muted)", height: 2 }} />0050</span>}
                  <span><i style={{ background: "var(--muted)", height: 1 }} />全市場平均（虛線）</span>
                </div>
              </div>
              <div className="panel-body">
                <p className="summary" style={{ marginTop: 0, fontSize: 16 }}>
                  策略累積報酬 <b className={trendClass(result.stats.totalReturn)}>{fmtPct(result.stats.totalReturn)}</b>
                  {result.stats.benchmarkReturn != null && (
                    <>
                      ，同期 0050 <b className={trendClass(result.stats.benchmarkReturn)}>{fmtPct(result.stats.benchmarkReturn)}</b>
                    </>
                  )}
                  ，全市場平均 <b className={trendClass(result.stats.marketReturn)}>{fmtPct(result.stats.marketReturn)}</b>。
                  最大回檔 <b>{fmtPct(result.stats.maxDrawdown, 1, false)}</b>
                  {result.stats.winRateVsMarket != null && (
                    <>
                      ，打敗市場的期數 <b>{fmtNum(result.stats.winRateVsMarket, 0)}%</b>
                    </>
                  )}
                  {result.stats.annualized != null && (
                    <>
                      ，換算年化 <b className={trendClass(result.stats.annualized)}>{fmtPct(result.stats.annualized, 1)}</b>
                    </>
                  )}
                  。
                </p>
                {result.warnings.map((w) => (
                  <p key={w} className="notice">
                    {w}
                  </p>
                ))}
              </div>
              <EquityPanel result={result} zoom={zoom} setZoom={setZoom} />
              <details className="table-toggle">
                <summary>每期持股與報酬（{result.periods.length} 期）</summary>
                <div className="table-scroll">
                  <table className="data">
                    <thead>
                      <tr>
                        <th>買進日</th>
                        <th>賣出日</th>
                        <th>策略</th>
                        <th>0050</th>
                        <th>市場平均</th>
                        <th className="left">持股</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...result.periods].reverse().map((p) => (
                        <tr key={p.start}>
                          <td className="num">{p.start}</td>
                          <td className="num">
                            {p.end}
                            {p.ongoing && <span className="muted">（持有中）</span>}
                          </td>
                          <td className={`num ${trendClass(p.ret)}`}>{fmtPct(p.ret)}</td>
                          <td className={`num ${trendClass(p.benchmark)}`}>{fmtPct(p.benchmark)}</td>
                          <td className={`num ${trendClass(p.marketAvg)}`}>{fmtPct(p.marketAvg)}</td>
                          <td className="left" style={{ whiteSpace: "normal", minWidth: 280 }}>
                            {p.picks.length === 0
                              ? "（無符合，持有現金）"
                              : p.picks.map((x) => (
                                  <span key={x.code} className="pick-chip">
                                    {x.name} <span className={trendClass(x.ret)}>{fmtPct(x.ret, 1)}</span>
                                  </span>
                                ))}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </section>

            {current && (
              <section className="panel section">
                <div className="panel-head">
                  <h2>目前符合條件</h2>
                  <span className="sub">{current.date} 收盤後，共 {current.picks.length} 檔</span>
                </div>
                {current.picks.length === 0 ? (
                  <div className="empty">今天沒有股票符合條件。</div>
                ) : (
                  <div className="table-scroll">
                    <table className="data">
                      <thead>
                        <tr>
                          <th className="left">股票</th>
                          <th>收盤價</th>
                          {shownFields.map((k) => (
                            <th key={k}>{label[k]?.label}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {current.picks.map((p) => (
                          <tr key={p.code}>
                            <td className="left">
                              <Link href={`/stock/${p.code}`}>
                                <span className="muted num">{p.code}</span>&nbsp; {p.name}
                              </Link>
                            </td>
                            <td className="num">{fmtNum(p.metrics.close)}</td>
                            {shownFields.map((k) => (
                              <td key={k} className="num">
                                {fmtNum(p.metrics[k], label[k]?.unit === "張" || label[k]?.unit === "天" || label[k]?.unit === "月" ? 0 : 2)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** 報酬曲線＋指到的日期數值；滑鼠移動只重繪這一塊，不重繪整個回測頁 */
function EquityPanel({
  result,
  zoom,
  setZoom,
}: {
  result: BacktestResult;
  zoom: [number, number] | null;
  setZoom: (z: [number, number] | null) => void;
}) {
  const [hoverPt, setHoverPt] = useState<number | null>(null);
  useEffect(() => setHoverPt(null), [result]);
                const eq = result.equity;
                const dates = eq.map((p) => p.date);
                const [a, b] = zoom ?? [0, eq.length - 1];
                // 縮放後以區間第一個點為 0% 重新計算
                const reb = (v: number | null, base: number | null) =>
                  v == null || base == null ? null : Math.round(((1 + v / 100) / (1 + base / 100) - 1) * 10000) / 100;
                const win = eq.slice(a, b + 1);
                const data = win.map((p) => ({
                  date: p.date,
                  strategy: reb(p.strategy, win[0].strategy) ?? 0,
                  benchmark: reb(p.benchmark, win[0].benchmark),
                  market: reb(p.market, win[0].market),
                }));
                const zoomed = a !== 0 || b !== eq.length - 1;
                // 指到的點（沒指時用區間最後一點），數值寫在圖上方，不用浮動提示框
                const pt = data[Math.min(hoverPt ?? data.length - 1, data.length - 1)];
                return (
                  <div className="panel-body" style={{ paddingTop: 0 }}>
                    <ChartRange
                      dates={dates}
                      range={[a, b]}
                      onChange={(r) => {
                        setHoverPt(null);
                        setZoom(r);
                      }}
                    />
                    <p className="muted lab-hint lab-readout">
                      {data[0].date} ～ {pt.date}
                      {hoverPt == null && zoomed ? "（區間）" : ""}：策略{" "}
                      <b className={trendClass(pt.strategy)}>{fmtPct(pt.strategy)}</b>
                      {pt.benchmark != null && (
                        <>
                          ，0050 <b className={trendClass(pt.benchmark)}>{fmtPct(pt.benchmark)}</b>
                        </>
                      )}
                      {pt.market != null && (
                        <>
                          ，全市場 <b className={trendClass(pt.market)}>{fmtPct(pt.market)}</b>
                        </>
                      )}
                    </p>
                    <div className="chart-box" style={{ padding: 0 }}>
                      <EquityChart
                        data={data}
                        benchmarkName={result.benchmarkName}
                        onHover={setHoverPt}
                        onZoom={(x, y) => {
                          setHoverPt(null);
                          setZoom([indexOfDate(dates, x, "start"), indexOfDate(dates, y, "end")]);
                        }}
                      />
                    </div>
                  </div>
                );
}
