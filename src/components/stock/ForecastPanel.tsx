"use client";

import { useState } from "react";
import { fmtNum } from "@/lib/format";
import type { ForecastHistoryRow, ForecastRecord } from "@/lib/ai/forecast";
import Info from "@/components/ui/Info";

export default function ForecastPanel({
  code,
  price,
  initial,
  initialHistory,
}: {
  code: string;
  price: number | null;
  initial: ForecastRecord[];
  initialHistory: ForecastHistoryRow[];
}) {
  const [list, setList] = useState(initial);
  const [history, setHistory] = useState(initialHistory);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const query = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/forecast", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = (await res.json()) as {
        forecasts?: ForecastRecord[];
        history?: ForecastHistoryRow[];
        error?: string;
      };
      if (data.error) setError(data.error);
      else {
        setList(data.forecasts ?? []);
        setHistory(data.history ?? []);
      }
    } catch (err) {
      setError(`無法連線到伺服器：${err instanceof Error ? err.message : err}`);
    } finally {
      setBusy(false);
    }
  };

  const links = list.find((f) => f.links.length)?.links ?? [];
  const fetchedAt = list[0]?.fetched_at;

  return (
    <section className="panel section">
      <div className="panel-head">
        <h2>
          法人預估
          <Info
            label="法人預估"
            text="由 Gemini 搜尋網路上的法人或分析師預估（優先採用 FactSet 共識），AI 整理可能有誤，請點來源核對。預估本益比＝目前股價 ÷ 預估 EPS。"
          />
        </h2>
        <button type="button" className="btn btn-inline" onClick={query} disabled={busy}>
          {busy ? (
            <>
              <span className="spinner" aria-hidden />
              查詢中（約 10～30 秒）
            </>
          ) : list.length ? (
            "重新查詢"
          ) : (
            "用 Gemini 查詢"
          )}
        </button>
      </div>

      {error && <p className="notice" style={{ margin: "12px 18px" }}>{error}</p>}

      {list.length === 0 ? (
        !error && <div className="empty" style={{ padding: "24px" }}>還沒有查詢過這家公司的法人預估。</div>
      ) : (
        <>
          <dl className="ind-list">
            {list.map((f) => {
              const pe = price != null && f.eps != null && f.eps > 0 ? price / f.eps : null;
              const detail = [f.source, f.source_date, f.note].filter(Boolean).join("，") || "沒有找到來源說明";
              return [
                <div key={`eps-${f.year}`} className="ind-row">
                  <dt>
                    {f.year} 年預估 EPS
                    <Info label={`${f.year} 年預估 EPS`} text={detail} />
                  </dt>
                  <dd className="num">{f.eps == null ? "查無" : `${fmtNum(f.eps)} 元`}</dd>
                </div>,
                <div key={`pe-${f.year}`} className="ind-row">
                  <dt>{f.year} 年預估本益比</dt>
                  <dd className="num">{pe == null ? "—" : `${fmtNum(pe)} 倍`}</dd>
                </div>,
              ];
            })}
          </dl>
          <details className="table-toggle">
            <summary>
              來源 {links.length} 則{fetchedAt ? `，查詢於 ${fetchedAt}` : ""}
            </summary>
            <ul className="source-list">
              {links.map((l) => (
                <li key={l.uri}>
                  <a href={l.uri} target="_blank" rel="noreferrer">
                    {l.title}
                  </a>
                </li>
              ))}
              {links.length === 0 && <li className="muted">Gemini 沒有提供來源連結，這次結果請謹慎參考。</li>}
            </ul>
          </details>
          {history.length > 0 && (
            <details className="table-toggle">
              <summary>歷次查詢紀錄（{history.length} 筆）</summary>
              <div className="table-scroll">
                <table className="data">
                  <thead>
                    <tr>
                      <th>查詢時間</th>
                      <th>年度</th>
                      <th>預估 EPS</th>
                      <th className="left">來源</th>
                      <th>來源日期</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((h, i) => (
                      <tr key={`${h.created_at}-${h.year}-${i}`}>
                        <td className="num muted">{h.created_at}</td>
                        <td className="num">{h.year}</td>
                        <td className="num">{h.eps == null ? "查無" : fmtNum(h.eps)}</td>
                        <td className="left">{h.source ?? "—"}</td>
                        <td className="num muted">{h.source_date ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </>
      )}
    </section>
  );
}
