import type { StockPlan } from "@/lib/strategy/stockPlan";
import { EXIT_LABEL, md, pct, tone } from "./format";

export default function TradesTab({ plan }: { plan: StockPlan | null }) {
  if (!plan || !plan.trades.length) return <p className="muted">這套策略在這段期間沒有交易。</p>;
  return (
    <>
      <p className="cs-tab-intro">
        買點亮燈的隔天收盤買進；持有中賣點亮燈、跌破停損、從高點回落超過移動停損、達到停利或持有到期，隔天收盤賣出。報酬已扣來回成本 0.585%。
      </p>
      <div className="table-scroll">
        <table className="data cs-trades">
          <thead>
            <tr>
              <th>買點亮燈</th>
              <th className="num">買進</th>
              <th className="num">賣出</th>
              <th className="num">持有</th>
              <th className="num">報酬</th>
              <th>出場原因</th>
            </tr>
          </thead>
          <tbody>
            {[...plan.trades].reverse().map((t) => (
              <tr key={t.entryDate} className={t.reason === "open" ? "cs-open" : ""}>
                <td>{t.signal}</td>
                <td className="num">
                  {md(t.entryDate)} <b>{t.entry}</b>
                </td>
                <td className="num">{t.exitDate ? <>{md(t.exitDate)} <b>{t.exit}</b></> : <span className="muted">—</span>}</td>
                <td className="num">{t.days} 日</td>
                <td className={`num ${tone(t.ret)}`}>{pct(t.ret)}</td>
                <td>
                  <span className={`cs-reason x-${t.reason}`}>
                    {t.reason === "sell" ? `賣點：${t.sellRule}` : EXIT_LABEL[t.reason]}
                    {t.reason === "open" && t.exitSignal ? `（${md(t.exitSignal)} 已出現出場訊號）` : ""}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
