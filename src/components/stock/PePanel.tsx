"use client";

import { useState } from "react";
import { fmtNum, fmtPct } from "@/lib/format";
import type { PeLadder, PeNote, PeVersion } from "@/lib/data/peNotes";
import Info from "@/components/ui/Info";
import PeCompare from "@/components/stock/PeCompare";
import { scenarioValues } from "@/components/stock/peFormat";

const ORIGIN = { manual: "手寫", gemini: "Gemini", restore: "還原" } as const;
const STATUS = { base: "目前基準", outdated: "已過時" } as const;

function Ladder({ l, price, live }: { l: PeLadder; price: number | null; live: boolean }) {
  const nowPe = price == null ? null : price / l.eps;
  const w = l.watch;
  const watching = w && nowPe != null && nowPe > w.from && nowPe < w.to;
  const gap = watching && price != null ? ((w.from * l.eps) / price - 1) * 100 : null;
  const rows = [
    ...l.levels.map((x) => ({ ...x, price: x.pe * l.eps, now: false })),
    ...(price != null && nowPe != null
      ? [{
          pe: nowPe,
          price,
          zone: live ? "目前收盤位階" : "存檔時收盤位階",
          anchor: watching ? `${w.label}（距${w.target} ${fmtPct(gap, 1)}）` : "—",
          now: true,
        }]
      : []),
  ].sort((a, b) => a.pe - b.pe);

  return (
    <section className="panel section" aria-labelledby="pl-h">
      <div className="panel-head">
        <h2 id="pl-h">{l.label} 本益比位階對照</h2>
        <span className="sub">以 EPS {fmtNum(l.eps)} 元計算</span>
      </div>
      {l.intro && <p className="pe-intro">{l.intro}</p>}
      <div className="table-scroll">
        <table className="data pe-table">
          <thead>
            <tr>
              <th>本益比</th>
              <th>對應股價</th>
              <th className="left">位階定義</th>
              <th className="left">對應操作錨點</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.now ? "now" : r.pe} className={r.now ? "pe-now" : undefined}>
                <td className="num">{fmtNum(r.pe, r.now ? 2 : 1)} 倍</td>
                <td className="num">{fmtNum(r.price, 1)} 元</td>
                <td className="left">{r.zone}</td>
                <td className="left pe-text">{r.anchor}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Scenarios({ note, price, ttmEps, live }: { note: PeNote; price: number | null; ttmEps: number | null; live: boolean }) {
  return (
    <section className="panel section" aria-labelledby="pe-h">
      <div className="panel-head">
        <h2 id="pe-h">
          多維度本益比
          <Info
            label="本益比"
            text="本益比＝收盤價 ÷ EPS。最新版用最新收盤價即時計算，舊版本用存檔當時的收盤價。近四季 EPS 取自資料庫，預估 EPS 與解讀來自筆記。"
          />
        </h2>
        <span className="sub">
          {live ? "最新收盤價" : "存檔時收盤價"} {price == null ? "—" : `${fmtNum(price)} 元`}，筆記整理於 {note.updated.replaceAll("-", "/")}
        </span>
      </div>
      <div className="table-scroll">
        <table className="data pe-table">
          <thead>
            <tr>
              <th>評估基準</th>
              <th>EPS</th>
              <th>本益比</th>
              <th className="left">估值解讀</th>
            </tr>
          </thead>
          <tbody>
            {note.scenarios.map((s) => {
              const v = scenarioValues(s, price, ttmEps);
              const src = [s.source, s.source_date].filter(Boolean).join("，");
              return (
                <tr key={s.label} className={s.status ? `pe-${s.status}` : undefined}>
                  <td>
                    {s.label}
                    {s.status && <span className="pe-tag">{STATUS[s.status]}</span>}
                  </td>
                  <td className="num">{v.epsText}</td>
                  <td className="num">{v.peText}</td>
                  <td className="left pe-text">
                    {s.note}
                    {src && <small className="pe-src">來源：{src}</small>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

const optionText = (v: PeVersion, latest: boolean) =>
  `第 ${v.no} 版｜${v.created_at.slice(0, 16)}｜${ORIGIN[v.origin]}${latest ? "（最新）" : ""}`;

export default function PePanel({
  code,
  initial,
  fileError,
  price,
  ttmEps,
}: {
  code: string;
  initial: PeVersion[];
  fileError?: string;
  price: number | null;
  ttmEps: number | null;
}) {
  const [versions, setVersions] = useState(initial); // 新到舊
  const [viewId, setViewId] = useState<number | null>(null); // null = 最新版
  const [compareId, setCompareId] = useState<number | null>(null);
  const [busy, setBusy] = useState<null | "gemini" | "restore">(null);
  const [error, setError] = useState<string | null>(null);

  const latest = versions[0] as PeVersion | undefined;
  const view = versions.find((v) => v.id === viewId) ?? latest;
  const other = versions.find((v) => v.id === compareId && v.id !== view?.id);
  const live = view === latest;

  // 選到正在比對的那一版時，兩邊對調，不要讓比對消失
  const pickView = (id: number) => {
    if (id === other?.id) setCompareId(view?.id ?? null);
    setViewId(id);
  };

  const call = async (kind: "gemini" | "restore", body: object) => {
    setBusy(kind);
    setError(null);
    try {
      const res = await fetch("/api/pe-notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, ...body }),
      });
      const data = (await res.json()) as { versions?: PeVersion[]; error?: string };
      if (data.error || !data.versions) setError(data.error ?? "更新失敗");
      else {
        setVersions(data.versions);
        setViewId(null);
        // 更新完直接和上一版比對
        setCompareId(data.versions[1]?.id ?? null);
      }
    } catch (err) {
      setError(`無法連線到伺服器：${err instanceof Error ? err.message : err}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <section className="panel section" aria-labelledby="pv-h">
        <div className="panel-head">
          <h2 id="pv-h">
            筆記版本
            <Info
              label="筆記版本"
              text="Gemini 會上網查最新的預估 EPS 與目標價，以最新版為底更新。每次更新都存成新版本，不會覆蓋舊的。操作錨點只沿用你原有的價位，有出入會提醒。AI 整理可能有誤，請點來源核對。"
            />
          </h2>
          <span className="sub">{versions.length ? `共 ${versions.length} 版` : "還沒有筆記"}</span>
          <button type="button" className="btn btn-inline" onClick={() => call("gemini", {})} disabled={!!busy}>
            {busy === "gemini" ? (
              <>
                <span className="spinner" aria-hidden />
                更新中（約 10～60 秒）
              </>
            ) : versions.length ? (
              "用 Gemini 更新"
            ) : (
              "用 Gemini 建立"
            )}
          </button>
        </div>
        {error && <p className="notice pe-notice">{error}</p>}
        {fileError && (
          <p className="notice pe-notice">
            讀不到手寫筆記，請檢查 <code>data/pe-notes.json</code>：{fileError}
          </p>
        )}
        {view ? (
          <>
            <div className="pe-bar">
              <label>
                檢視
                <select value={view.id} onChange={(e) => pickView(Number(e.target.value))}>
                  {versions.map((v) => (
                    <option key={v.id} value={v.id}>{optionText(v, v === latest)}</option>
                  ))}
                </select>
              </label>
              <label>
                比對
                <select
                  value={other?.id ?? ""}
                  onChange={(e) => setCompareId(e.target.value ? Number(e.target.value) : null)}
                  disabled={versions.length < 2}
                >
                  <option value="">{versions.length < 2 ? "有兩版以上才能比對" : "不比對"}</option>
                  {versions.filter((v) => v.id !== view.id).map((v) => (
                    <option key={v.id} value={v.id}>{optionText(v, v === latest)}</option>
                  ))}
                </select>
              </label>
              {!live && (
                <button type="button" className="btn btn-inline" onClick={() => call("restore", { restore: view.id })} disabled={!!busy}>
                  {busy === "restore" ? "還原中" : "還原成這一版"}
                </button>
              )}
            </div>
            {view.warnings.length > 0 && (
              <div className="notice pe-notice">
                <b>這一版需要核對</b>
                <ul>
                  {view.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </div>
            )}
            {view.links.length > 0 && (
              <details className="table-toggle">
                <summary>來源 {view.links.length} 則</summary>
                <ul className="source-list">
                  {view.links.map((l) => (
                    <li key={l.uri}>
                      <a href={l.uri} target="_blank" rel="noreferrer">{l.title}</a>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        ) : (
          <div className="empty">這檔還沒有本益比筆記。按「用 Gemini 建立」產生第一版，或在 data/pe-notes.json 手寫。</div>
        )}
      </section>

      {view && other && <PeCompare a={other.id < view.id ? other : view} b={other.id < view.id ? view : other} />}
      {view && (
        <>
          <Scenarios note={view.note} price={live ? price : view.price} ttmEps={live ? ttmEps : view.ttm_eps} live={live} />
          {view.note.ladder && <Ladder l={view.note.ladder} price={live ? price : view.price} live={live} />}
        </>
      )}
    </>
  );
}
