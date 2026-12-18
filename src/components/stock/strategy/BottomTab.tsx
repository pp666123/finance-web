import type { StockBottom } from "@/lib/signals/bottom";
import { md, pct, rate, tone, zhang } from "./format";

export default function BottomTab({ b }: { b: StockBottom | null }) {
  if (!b) return <p className="muted">資料不足（至少要 130 個交易日）。</p>;
  const n = b.now;
  const check = (ok: boolean, label: string, detail: string) => (
    <li className={ok ? "ok" : ""}>
      <span className="bt-mark" aria-hidden>{ok ? "✓" : "○"}</span>
      <b>{label}</b> <span className="muted">{detail}</span>
    </li>
  );
  const st = b.stats;
  return (
    <>
      <p className="cs-tab-intro">
        跌得比這檔自己平常深 1.5 倍以上之後，出現 V 形反彈、但還沒漲回月線時亮燈。全市場回測：隔天買進 20 日後平均約 +8%、上漲約 77%，
        但 20 日內平均也會先跌約 5%，進場後仍要設停損。這檔在自選股裡的話，亮燈時會推播（設定頁可以關掉）。
      </p>
      <p className={`cs-now ${b.active ? "bt-on" : ""}`}>
        <b>目前：</b>
        {n.text}
      </p>
      <ul className="bt-check">
        {check(n.deep, "跌夠深", `近 10 日低點 ${n.low}（${n.lowDate}）距之前高點 ${pct(n.drawdown)}；這檔的門檻 ${pct(b.threshold)}`)}
        {check(n.daysSinceLow >= 3, "止跌", n.daysSinceLow >= 3 ? `低點在 ${n.daysSinceLow} 個交易日前，之後沒再破底` : "最近 3 天內還在破底")}
        {check(n.rebound >= 8, "反彈 ≥ 8%", `目前比低點 ${pct(n.rebound)}`)}
        {check(n.aboveMa10, "站上 10 日線", n.aboveMa10 ? "已站上" : "還在 10 日線下")}
        {check(n.belowMa20, "還在 20 日線下", n.belowMa20 ? "還沒漲回月線，仍在落底區" : "已經站回 20 日線，落底買點已過")}
      </ul>
      {b.events.length === 0 ? (
        <p className="muted">這段期間（{b.now.date} 以前）沒有亮過燈。</p>
      ) : (
        <>
          <p className="summary">
            這檔亮過 <b>{st.n}</b> 次{st.up20 != null && (
              <>
                ，隔天買進 20 日後上漲 <b>{rate(st.up20)}</b>、平均 <b className={tone(st.avg20)}>{pct(st.avg20)}</b>（這檔任何一天買進平均 {pct(st.base20)}），
                20 日內平均最多先跌 <b className="down">{pct(st.worst20)}</b>
              </>
            )}
            。{st.n < 5 && <span className="muted">次數很少，參考全市場的結果比較可靠。</span>}
          </p>
          <div className="table-scroll">
            <table className="data cs-trades">
              <thead>
                <tr>
                  <th>亮燈</th>
                  <th className="num">之前跌幅</th>
                  <th className="num">低點 → 亮燈收盤</th>
                  <th>法人 5 日</th>
                  <th className="num">隔天買</th>
                  <th className="num">10 日後</th>
                  <th className="num">20 日後</th>
                  <th className="num">20 日內最多跌</th>
                </tr>
              </thead>
              <tbody>
                {[...b.events].reverse().map((e) => (
                  <tr key={e.date}>
                    <td>{e.date}</td>
                    <td className="num down">{pct(e.drawdown)}</td>
                    <td className="num">
                      {md(e.lowDate)} {e.low} → <b>{e.close}</b> <span className="up">{pct(e.rebound)}</span>
                    </td>
                    <td>{e.inst5 == null ? "—" : e.instBuy ? <span className="up">⭐ {zhang(e.inst5)}</span> : <span className="muted">{zhang(e.inst5)}</span>}</td>
                    <td className="num">{e.entry ?? <span className="muted">明天</span>}</td>
                    <td className={`num ${tone(e.r10)}`}>{e.r10 == null ? <span className="muted">未滿</span> : pct(e.r10)}</td>
                    <td className={`num ${tone(e.r20)}`}>{e.r20 == null ? <span className="muted">未滿</span> : pct(e.r20)}</td>
                    <td className="num down">{e.low20 == null ? "—" : pct(e.low20)}</td>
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
