"use client";

import { fmtNum, fmtPct } from "@/lib/format";
import type { PeLadder, PeNote, PeVersion } from "@/lib/data/peNotes";
import Info from "@/components/ui/Info";
import { useNoteVersions, VersionPanel } from "@/components/stock/NoteVersions";
import PeCompare from "@/components/stock/PeCompare";
import { scenarioValues } from "@/components/stock/peFormat";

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
  const s = useNoteVersions("/api/pe-notes", code, initial);
  const { view, live, pair } = s;
  return (
    <>
      <VersionPanel
        s={s}
        title="筆記版本"
        info="Gemini 會上網查最新的預估 EPS 與目標價，以最新版為底更新。每次更新都存成新版本，不會覆蓋舊的。操作錨點只沿用你原有的價位，有出入會提醒。AI 整理可能有誤，請點來源核對。"
        labels={{
          create: "用 Gemini 建立",
          update: "用 Gemini 更新",
          busy: "更新中（約 10～60 秒）",
          empty: "這檔還沒有本益比筆記。按「用 Gemini 建立」產生第一版，或在 data/pe-notes.json 手寫。",
        }}
        file="data/pe-notes.json"
        fileError={fileError}
      >
        {view && view.links.length > 0 && (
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
      </VersionPanel>

      {pair && <PeCompare a={pair.a} b={pair.b} />}
      {view && (
        <>
          <Scenarios note={view.note} price={live ? price : view.price} ttmEps={live ? ttmEps : view.ttm_eps} live={live} />
          {view.note.ladder && <Ladder l={view.note.ladder} price={live ? price : view.price} live={live} />}
        </>
      )}
    </>
  );
}
