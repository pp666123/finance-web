"use client";

import type { BuyOptimization, RankedBuy } from "@/lib/signals/buyRules";
import Verdict from "./Verdict";
import { BUY_COLOR, pct, rate, tone, zhang } from "./format";

export default function BuyRulesTab({
  o,
  rules,
  selected,
  onPick,
}: {
  o: BuyOptimization | null;
  rules: RankedBuy[];
  selected: string | null;
  onPick: (id: string) => void;
}) {
  const shown = rules.find((r) => r.rule.id === selected) ?? null;
  if (!o || !rules.length) return <p className="muted">{o?.note ?? "資料不足（至少要 120 個交易日），找不到買點規則。"}</p>;
  return (
    <>
      <p className="cs-tab-intro">
        只用這檔自己的資料試了 {o.tested} 組買點規則（急跌、法人買超、回檔、超跌…），前半段（到 {o.mid}）挑參數、後半段驗證。
        選一個當這檔的買點，上方策略和圖會跟著重算。
      </p>
      {o.note && <p className="notice" style={{ marginTop: 0 }}>{o.note}</p>}
      <div className="table-scroll">
        <table className="data chip-table chip-bt cs-rules-t">
          <thead>
            <tr>
              <th>買點規則（選一個）</th>
              <th className="num">看幾日</th>
              <th className="num">前半段 平均 / 一般日</th>
              <th className="num">後半段 平均 / 一般日</th>
              <th>驗證</th>
            </tr>
          </thead>
          <tbody>
            {rules.map((r, i) => {
              const on = r.rule.id === selected;
              return (
                <tr key={r.rule.id} className={on ? "chip-main" : ""}>
                  <td>
                    <button type="button" className="cs-rule-pick" aria-pressed={on} onClick={() => onPick(r.rule.id)}>
                      <span className={`cs-radio ${on ? "on" : ""}`} aria-hidden />
                      <span className={`cs-fam bf-${r.rule.family}`}>{r.rule.short}</span>
                      {r.rule.label}
                      {i === 0 && <span className="cs-best">最佳</span>}
                    </button>
                  </td>
                  <td className="num">{r.rule.H} 日</td>
                  <td className="num">
                    <span className={tone(r.train.avg)}>{pct(r.train.avg)}</span> <span className="muted">/ {pct(r.train.base)}</span>
                    <small>{r.train.n} 次・漲 {rate(r.train.up)}</small>
                  </td>
                  <td className="num">
                    <span className={tone(r.test.avg)}>{pct(r.test.avg)}</span> <span className="muted">/ {pct(r.test.base)}</span>
                    <small>{r.test.n} 次・漲 {rate(r.test.up)}</small>
                  </td>
                  <td><Verdict r={r} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {shown && (
        <>
          <h3 className="chip-h3">
            <span style={{ color: BUY_COLOR, marginRight: 4 }}>▲</span>
            <span className={`cs-fam bf-${shown.rule.family}`}>{shown.rule.short}</span>每一次買點（{shown.points.length}）
          </h3>
          <div className="table-scroll">
            <table className="data cs-trades">
              <thead>
                <tr>
                  <th>訊號日</th>
                  <th className="num">收盤</th>
                  <th className="num">觸發</th>
                  <th className="num">法人</th>
                  <th className="num">隔天買</th>
                  <th className="num">{shown.rule.H} 日後</th>
                  <th className="num">期間最低／最高</th>
                </tr>
              </thead>
              <tbody>
                {[...shown.points].reverse().map((p) => (
                  <tr key={p.date}>
                    <td>{p.date}</td>
                    <td className="num">{p.close}</td>
                    <td className={`num ${tone(p.move)}`}>{pct(p.move)}</td>
                    <td className="num">{p.inst == null ? "—" : zhang(p.inst)}</td>
                    <td className="num">{p.buyPrice ?? <span className="muted">明天</span>}</td>
                    <td className="num">
                      {p.after == null ? <span className="muted">未滿</span> : <>{p.after} <span className={tone(p.ret)}>{pct(p.ret)}</span></>}
                    </td>
                    <td className="num">
                      {p.low == null ? "—" : (
                        <>
                          <span className="down">{pct(p.low)}</span> / <span className="up">{pct(p.high)}</span>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
