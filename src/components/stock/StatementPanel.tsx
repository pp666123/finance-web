"use client";

/** 個股 › 財報：現金流量、週轉天數、財務結構 */
import { useCallback, useEffect, useState } from "react";
import { CashFlowChart, TurnoverChart } from "@/components/charts/Charts";
import Info from "@/components/ui/Info";
import { fmtNum, fmtYi, toYi } from "@/lib/format";
import type { StatementView } from "@/lib/data/statements";

const days = (v: number | null | undefined) => (v == null ? "—" : `${v.toFixed(0)} 天`);
const pc = (v: number | null | undefined, d = 0) => (v == null ? "—" : `${v.toFixed(d)}%`);
const yi = (v: number | null | undefined) => (v == null ? "—" : `${fmtYi(v, Math.abs(v) >= 1e7 ? 0 : 1)} 億`);

export default function StatementPanel({ code, initial }: { code: string; initial: StatementView }) {
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch("/api/statements", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }), signal });
        const d = (await res.json()) as { view?: StatementView; error?: string };
        if (d.view) setV(d.view);
        if (d.error) setError(d.error);
        setBusy(false);
      } catch (e) {
        if (signal?.aborted) return; // 離開這一頁：不用更新畫面
        setError(`無法連線到伺服器：${e instanceof Error ? e.message : e}`);
        setBusy(false);
      }
    },
    [code],
  );
  // 第一次看這檔、或出了新一季財報：自動補抓一次，之後都讀資料庫
  const need = initial.missing > 0;
  useEffect(() => {
    if (!need) return;
    const c = new AbortController();
    void load(c.signal);
    return () => c.abort();
  }, [need, load]);

  const last = v.points.at(-1);
  const ly = last && v.points.find((p) => p.idx === last.idx - 4);
  const has = (k: "dio" | "dso" | "fcf") => v.points.some((p) => p[k] != null);
  const vs = (cur: number | null | undefined, old: number | null | undefined, f: (x: number | null | undefined) => string) => (cur == null || old == null ? undefined : `去年同季 ${f(old)}`);
  const chart = v.points.slice(-12);

  const tiles: { label: string; value: string; sub?: string; how: string }[] = [
    { label: "營業現金流", value: yi(v.ttm?.cfo), sub: v.ttm?.net_income != null ? `稅後淨利 ${yi(v.ttm.net_income)}` : undefined, how: v.financial ? "近四季營業活動的淨現金流，包含存款、放款的變動。" : "近四季本業實際收進來的現金。長期應該和稅後淨利差不多或更高。" },
    { label: "自由現金流", value: yi(v.ttm?.fcf), sub: v.ttm?.capex != null ? `資本支出 ${yi(v.ttm.capex)}` : undefined, how: "近四季營業現金流 − 購買不動產、廠房及設備的支出。" },
    { label: "現金流／淨利", value: pc(v.ttm?.cash_quality), how: "近四季營業現金流 ÷ 稅後淨利。100% 以上代表獲利都有收到現金；虧損時不計算。" },
    { label: "存貨周轉天數", value: days(last?.dio), sub: vs(last?.dio, ly?.dio, days), how: "平均存貨 ÷ 當季營業成本 × 當季天數。存貨平均放多久才賣掉，不同產業差很多，要和自己過去比。" },
    { label: "應收帳款天數", value: days(last?.dso), sub: vs(last?.dso, ly?.dso, days), how: "平均應收票據與帳款 ÷ 當季營收 × 當季天數。賣出後平均多久收到錢。" },
    { label: "應付帳款天數", value: days(last?.dpo), sub: vs(last?.dpo, ly?.dpo, days), how: "平均應付票據與帳款 ÷ 當季營業成本 × 當季天數。進貨後平均多久付款。" },
    { label: "現金循環天數", value: days(last?.ccc), sub: vs(last?.ccc, ly?.ccc, days), how: "存貨天數 + 應收天數 − 應付天數。從付錢進貨到收回現金要多久，越短越不佔用資金。" },
    { label: "流動比率", value: pc(last?.current_ratio), sub: last?.quick_ratio != null ? `速動比率 ${pc(last.quick_ratio)}` : undefined, how: "流動資產 ÷ 流動負債。速動比率再扣掉存貨和預付款項。" },
    { label: "負債比率", value: pc(last?.debt_ratio, 1), sub: vs(last?.debt_ratio, ly?.debt_ratio, (x) => pc(x, 1)), how: "負債總額 ÷ 資產總額。" },
    { label: "ROE（近四季）", value: pc(v.ttm?.roe, 1), how: "近四季歸屬母公司淨利 ÷ 平均母公司權益。" },
    { label: "股價淨值比", value: v.pbr == null ? "—" : `${fmtNum(v.pbr)} 倍`, sub: last?.bvps != null ? `每股淨值 ${fmtNum(last.bvps)} 元` : undefined, how: "最新收盤價 ÷ 每股參考淨值。" },
  ];
  const shown = tiles.filter((t) => t.value !== "—");

  return (
    <section className="panel section" aria-labelledby="st-h">
      <div className="panel-head">
        <h2 id="st-h">
          現金流量與營運週轉
          <Info label="現金流量與營運週轉" text="來自公開資訊觀測站的現金流量表和資產負債表。現金流量是由年初累計數相減得到的單季值。第一次看這檔時會自動抓最近 8 季的明細，之後直接讀資料庫。" />
        </h2>
        <span className="sub">
          {last ? `到 ${last.label}` : ""}
          {v.ttm ? `，近四季 = ${v.ttm.label}` : ""}
        </span>
        {busy ? (
          <span className="sm-busy" role="status">
            <span className="spinner" aria-hidden />
            正在抓這檔的財報明細（約 40 秒，只需要一次）
          </span>
        ) : (
          v.missing > 0 && (
            <button type="button" className="btn btn-inline" onClick={() => load()}>
              抓取明細
            </button>
          )
        )}
      </div>
      {error && <p className="notice pe-notice">{error}</p>}
      {shown.length === 0 ? (
        <div className="empty">{busy ? "資料抓回來後會自動顯示。" : "還沒有這檔的現金流量與資產負債資料。"}</div>
      ) : (
        <>
          <div className="sm-tiles">
            {shown.map((t) => (
              <div key={t.label} className="dv-tile">
                <span className="dv-l">
                  {t.label}
                  <Info label={t.label} text={t.how} />
                </span>
                <b className="num">{t.value}</b>
                {t.sub && <small className="muted num">{t.sub}</small>}
              </div>
            ))}
          </div>
          {v.notes.length > 0 && (
            <ul className="sm-notes">
              {v.notes.map((n) => (
                <li key={n.text} className={n.tone}>
                  <b>{n.tone === "warn" ? "留意" : "正面"}</b>
                  {n.text}
                </li>
              ))}
            </ul>
          )}
          {v.financial ? (
            <p className="hint sm-foot">金融業的營業現金流包含存款、放款與投資部位的變動，正負不代表獲利有沒有收到現金；也沒有存貨與應收帳款，所以不列週轉天數。</p>
          ) : (
            !busy && !has("dso") && <p className="hint sm-foot">缺少這檔的營業成本或存貨、應收明細，週轉天數暫時算不出來。</p>
          )}

          <div className="sm-charts">
            <div>
              <div className="sm-ch">
                <h3>現金流量與獲利</h3>
                <span className="muted">單季，億元</span>
                <div className="legend">
                  <span><i style={{ background: "var(--rev)" }} />營業現金流</span>
                  {has("fcf") && <span><i style={{ background: "var(--eps)" }} />自由現金流</span>}
                  <span><i style={{ background: "var(--ink)", height: 2 }} />稅後淨利</span>
                </div>
              </div>
              <div className="chart-box short">
                <CashFlowChart data={chart.map((p) => ({ label: p.label, cfo: toYi(p.cfo), fcf: toYi(p.fcf), net: toYi(p.net_income) }))} hasFcf={has("fcf")} />
              </div>
            </div>
            {has("dso") && (
              <div>
                <div className="sm-ch">
                  <h3>週轉天數</h3>
                  <span className="muted">天</span>
                  <div className="legend">
                    {has("dio") && <span><i style={{ background: "var(--rev)" }} />存貨</span>}
                    <span><i style={{ background: "var(--eps)" }} />應收</span>
                    <span><i style={{ background: "var(--margin)" }} />應付</span>
                  </div>
                </div>
                <div className="chart-box short">
                  <TurnoverChart data={chart.filter((p) => p.dso != null || p.dio != null).map((p) => ({ label: p.label, dio: p.dio, dso: p.dso, dpo: p.dpo }))} />
                </div>
              </div>
            )}
          </div>

          <details className="table-toggle">
            <summary>看各季明細（{v.points.length} 季）</summary>
            <div className="table-scroll">
              <table className="data">
                <thead>
                  <tr>
                    <th>季度</th>
                    <th>營業現金流</th>
                    <th>投資現金流</th>
                    <th>籌資現金流</th>
                    <th>資本支出</th>
                    <th>自由現金流</th>
                    <th>稅後淨利</th>
                    <th>存貨</th>
                    <th>存貨天數</th>
                    <th>應收天數</th>
                    <th>應付天數</th>
                    <th>現金循環</th>
                    <th>流動比率</th>
                    <th>速動比率</th>
                    <th>負債比率</th>
                    <th>每股淨值</th>
                  </tr>
                </thead>
                <tbody>
                  {[...v.points].reverse().map((p) => (
                    <tr key={p.label}>
                      <td className="num">{p.label}</td>
                      <td className="num">{fmtYi(p.cfo)}</td>
                      <td className="num">{fmtYi(p.cfi)}</td>
                      <td className="num">{fmtYi(p.cff)}</td>
                      <td className="num">{fmtYi(p.capex)}</td>
                      <td className="num">{fmtYi(p.fcf)}</td>
                      <td className="num">{fmtYi(p.net_income)}</td>
                      <td className="num">{fmtYi(p.inventory)}</td>
                      <td className="num">{p.dio == null ? "—" : p.dio.toFixed(0)}</td>
                      <td className="num">{p.dso == null ? "—" : p.dso.toFixed(0)}</td>
                      <td className="num">{p.dpo == null ? "—" : p.dpo.toFixed(0)}</td>
                      <td className="num">{p.ccc == null ? "—" : p.ccc.toFixed(0)}</td>
                      <td className="num">{pc(p.current_ratio)}</td>
                      <td className="num">{pc(p.quick_ratio)}</td>
                      <td className="num">{pc(p.debt_ratio, 1)}</td>
                      <td className="num">{fmtNum(p.bvps)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="hint sm-foot">金額單位億元，現金流量與淨利是單季值，存貨是季底餘額。</p>
          </details>
        </>
      )}
    </section>
  );
}
