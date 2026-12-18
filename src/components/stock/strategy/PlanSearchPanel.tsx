"use client";

import type { PlanCandidate, PlanSearch } from "@/lib/strategy/stockPlan";
import { exitText, pct, posTone, rate, tone } from "./format";

function CandRow({ c, tag, onApply, applying, isCurrent }: { c: PlanCandidate; tag: string; onApply?: () => void; applying: boolean; isCurrent?: boolean }) {
  const beat = (r: number, h: number) => (r >= h ? "win" : "lose");
  return (
    <tr className={tag === "建議" ? "chip-main" : ""}>
      <td>
        <span className={`os-tag t-${tag}`}>{tag}</span>
      </td>
      <td>
        <span className="cs-fam">{c.buyShort}</span>
        <small className="os-sub">{c.buyLabel}</small>
      </td>
      <td>{c.sellShorts.length ? c.sellShorts.join("＋") : <span className="muted">不用賣點</span>}<small className="os-sub">{exitText(c.opts)}</small></td>
      <td className="num">
        <b className={tone(c.total)}>{pct(c.total)}</b>
        <small className="os-sub">持有 {pct(c.hold)}</small>
      </td>
      <td className={`num os-half ${beat(c.first.ret, c.first.hold)}`}>
        {pct(c.first.ret)}
        <small className="os-sub">持有 {pct(c.first.hold)}・{c.first.n} 筆</small>
      </td>
      <td className={`num os-half ${beat(c.second.ret, c.second.hold)}`}>
        {pct(c.second.ret)}
        <small className="os-sub">持有 {pct(c.second.hold)}・{c.second.n} 筆</small>
      </td>
      <td className="num down">{pct(c.maxDD)}</td>
      <td className="num">
        <span className={posTone(c.buyPos, true)}>{c.buyPos == null ? "—" : Math.round(c.buyPos)}</span>
        {" / "}
        <span className={posTone(c.sellPos, false)}>{c.sellPos == null ? "—" : Math.round(c.sellPos)}</span>
      </td>
      <td className="num">
        {c.trades} 筆
        <small className="os-sub">勝率 {rate(c.winRate)}</small>
      </td>
      <td>
        {isCurrent ? (
          <span className="muted">使用中</span>
        ) : (
          onApply && (
            <button type="button" className="btn btn-inline" onClick={onApply} disabled={applying}>
              套用
            </button>
          )
        )}
      </td>
    </tr>
  );
}

export default function PlanSearchPanel({
  r,
  onApply,
  onClose,
  applying,
}: {
  r: PlanSearch;
  onApply: (c: PlanCandidate) => void;
  onClose: () => void;
  applying: boolean;
}) {
  const same = (a: PlanCandidate | null, b: PlanCandidate | null) =>
    !!a && !!b && a.buyId === b.buyId && a.sellIds.join() === b.sellIds.join() && exitText(a.opts) === exitText(b.opts);
  const trusted = r.check ? r.check.secondRet >= r.check.secondHold : false;
  return (
    <div className="os">
      <div className="os-head">
        <b>最佳組合搜尋</b>
        <span className="muted">試了 {r.tested.toLocaleString()} 組；前半段到 {r.mid}，綠底 = 那一段贏過一直持有</span>
        <button type="button" className="link-btn" onClick={onClose}>關閉</button>
      </div>
      {r.note && <p className={trusted ? "os-note ok" : "os-note warn"}>{r.note}</p>}
      <div className="table-scroll">
        <table className="data os-table">
          <thead>
            <tr>
              <th></th>
              <th>買點</th>
              <th>賣點／出場</th>
              <th className="num">整段</th>
              <th className="num">前半段</th>
              <th className="num">後半段</th>
              <th className="num">最大回檔</th>
              <th className="num" title="買進日／賣出日的收盤在前後 10 個交易日裡的位置：0 = 最低、100 = 最高">買點／賣點位置</th>
              <th className="num">交易</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {r.best && <CandRow c={r.best} tag="建議" onApply={() => onApply(r.best!)} applying={applying} isCurrent={same(r.best, r.current)} />}
            {r.runnersUp.map((c) => (
              <CandRow key={c.buyId + c.sellIds.join() + exitText(c.opts)} c={c} tag="其他" onApply={() => onApply(c)} applying={applying} isCurrent={same(c, r.current)} />
            ))}
            {r.check && !same(r.check.pick, r.best) && (
              <CandRow c={r.check.pick} tag="只看前半段" onApply={() => onApply(r.check!.pick)} applying={applying} isCurrent={same(r.check.pick, r.current)} />
            )}
            {r.current && ![r.best, ...r.runnersUp, r.check?.pick ?? null].some((c) => same(c, r.current)) && (
              <CandRow c={r.current} tag="目前" applying={applying} isCurrent />
            )}
          </tbody>
        </table>
      </div>
      <p className="muted os-foot">
        評分：每一段算「策略報酬 − ½ 最大回檔 − ½ 同期持有報酬」，兩段都及格的才比兩段平均（有一段不及格的排在後面），
        再依「買點／賣點位置」加減分（買得越接近前後 10 天的低點、賣得越接近高點越好）；交易不到 10 筆的按比例打折。
        「只看前半段」是只用前半段挑出來的組合，看它在後半段（沒看過的行情）的表現，用來判斷結果可不可信。
      </p>
    </div>
  );
}
