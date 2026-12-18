"use client";

import { Fragment } from "react";
import type { RankedRule, SellOptimization } from "@/lib/signals/sellRules";
import Verdict from "./Verdict";
import { md, pct, rate, tone } from "./format";

export default function SellRulesTab({
  o,
  rules,
  colors,
  onToggle,
}: {
  o: SellOptimization | null;
  rules: RankedRule[];
  colors: Map<string, string>;
  onToggle: (id: string) => void;
}) {
  const z = (v: number | null) => (v == null ? "—" : `${Math.round(v).toLocaleString()} 張`);
  if (!o || !o.best) return <p className="muted">{o?.note ?? "資料不足（至少要 120 個交易日），無法找賣點。"}</p>;
  return (
    <>
      <p className="cs-tab-intro">
        試了 {o.tested} 組賣點規則，找出「訊號隔天賣出後 5 或 10 日最常下跌」的；前半段（到 {o.mid}）挑參數、後半段驗證。
        可以複選，持有中任一個亮燈就賣。
        {o.avgVol != null && <span className="muted">（「倍日均量」：這檔近 20 日均量 {z(o.avgVol)}）</span>}
      </p>
      {o.active && (
        <p className="cs-now">
          <b className="cs-sell-on">▼ 賣點亮燈：</b>
          {md(o.active.date)} 符合「{o.best.rule.label}」。
        </p>
      )}
      {o.note && <p className="notice" style={{ marginTop: 0 }}>{o.note}</p>}
      <div className="table-scroll">
        <table className="data chip-table chip-bt cs-rules-t">
          <thead>
            <tr>
              <th>賣點規則（可複選）</th>
              <th className="num">看幾日</th>
              <th className="num">前半段 平均 / 一般日</th>
              <th className="num">後半段 平均 / 一般日</th>
              <th>驗證</th>
            </tr>
          </thead>
          <tbody>
            {rules.map((r, i) => {
              const color = colors.get(r.rule.id);
              return (
                <tr key={r.rule.id} className={color ? "chip-main" : ""}>
                  <td>
                    <button type="button" className="cs-rule-pick" aria-pressed={!!color} onClick={() => onToggle(r.rule.id)}>
                      <span className="cs-rule-tri" style={{ color: color ?? "transparent", borderColor: color ?? "var(--line)" }} aria-hidden>
                        ▼
                      </span>
                      <span className={`cs-fam f-${r.rule.family}`}>{r.rule.short}</span>
                      {r.rule.label}
                      {i === 0 && <span className="cs-best">最佳</span>}
                    </button>
                  </td>
                  <td className="num">{r.rule.H} 日</td>
                  <td className="num">
                    <span className={tone(r.train.avg)}>{pct(r.train.avg)}</span> <span className="muted">/ {pct(r.train.base)}</span>
                    <small>{r.train.n} 次・跌 {rate(r.train.down)}</small>
                  </td>
                  <td className="num">
                    <span className={tone(r.test.avg)}>{pct(r.test.avg)}</span> <span className="muted">/ {pct(r.test.base)}</span>
                    <small>{r.test.n} 次・跌 {rate(r.test.down)}</small>
                  </td>
                  <td><Verdict r={r} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="muted lab-hint" style={{ margin: "6px 0 14px" }}>
        「△ 樣本不足」的規則前半段幾乎沒出現（例如「高檔轉弱」只在漲過頭時才有），無法驗證，但常能抓到波段高點。
        一般日子 = 同期間任何一天賣出後的平均；這檔一路上漲時一般日子是正的，賣點做到的是「之後幾天比平常差」。
      </p>
      {rules.filter((x) => colors.has(x.rule.id)).map((shown) => (
        <Fragment key={shown.rule.id}>
          <h3 className="chip-h3">
            <span style={{ color: colors.get(shown.rule.id), marginRight: 4 }}>▼</span>
            <span className={`cs-fam f-${shown.rule.family}`}>{shown.rule.short}</span>每一次賣點（{shown.points.length}）
          </h3>
          <div className="table-scroll">
            <table className="data cs-trades">
              <thead>
                <tr>
                  <th>訊號日</th>
                  <th className="num">股價</th>
                  <th className="num">法人</th>
                  <th className="num">隔天賣</th>
                  <th className="num">{shown.rule.H} 日後</th>
                  <th className="num">期間最低／最高</th>
                </tr>
              </thead>
              <tbody>
                {[...shown.points].reverse().map((p) => (
                  <tr key={p.date}>
                    <td>{p.date}</td>
                    <td className="num">
                      {shown.rule.family === "C" ? <span className="muted">均線 {p.refClose}</span> : p.refClose} → <b>{p.close}</b>{" "}
                      <span className="up">{pct(p.rise)}</span>
                    </td>
                    <td className="num">{p.inst == null ? "—" : z(p.inst)}</td>
                    <td className="num">{p.sellPrice ?? <span className="muted">明天</span>}</td>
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
        </Fragment>
      ))}
    </>
  );
}
