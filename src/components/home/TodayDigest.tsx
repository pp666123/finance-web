import Link from "@/components/ui/Link";
import type { SignalRow } from "@/lib/notify/signals";
import type { StockHealth } from "@/lib/signals/financeAlerts";

const KIND = { buy: { icon: "▲", label: "買點", cls: "k-buy" }, sell: { icon: "▼", label: "賣點", cls: "k-sell" }, bottom: { icon: "◆", label: "落底", cls: "k-bottom" } };
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

/** 總覽：自選股最近 3 個交易日的訊號＋新出現的財報警示，點了到個股頁 */
export default function TodayDigest({
  signals,
  stocks,
  marketBottoms,
  dataDate,
}: {
  signals: SignalRow[];
  stocks: StockHealth[];
  marketBottoms: number | null;
  dataDate: string | null;
}) {
  const fresh = stocks.flatMap((s) =>
    s.alerts.filter((a) => a.isNew && (a.severity === "high" || a.severity === "mid")).map((a) => ({ s, a })),
  );
  const attention = stocks.filter((s) => s.level === "high" || s.level === "mid");
  const empty = !signals.length && !fresh.length;
  return (
    <section className="panel section digest" aria-labelledby="dg-h">
      <div className="panel-head">
        <h2 id="dg-h">今天的重點</h2>
        <span className="sub">自選股 {stocks.length} 檔{dataDate ? `・股價與法人資料到 ${dataDate}` : ""}</span>
        <div className="cs-head-right">
          <Link href="/watchlist" className="link-btn">看自選股</Link>
        </div>
      </div>
      <div className="panel-body">
        {stocks.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            還沒有自選股。到 <Link href="/watchlist">自選股</Link> 加入，或在個股頁按「加入自選股」，之後這裡會列出它們的買點、賣點、落底與財報警示。
          </p>
        ) : empty ? (
          <p className="dg-calm">
            <span aria-hidden>✓</span> 最近 3 個交易日自選股沒有新的買賣訊號，也沒有新的財報警示。
            {attention.length > 0 && <span className="muted">（仍有 {attention.length} 檔財報指標轉弱，見自選股頁）</span>}
          </p>
        ) : (
          <ul className="dg-list">
            {signals.map((r) => (
              <li key={r.id}>
                <span className={`dg-kind ${KIND[r.kind].cls}`}>
                  <span aria-hidden>{KIND[r.kind].icon}</span>
                  {KIND[r.kind].label}
                </span>
                <span className="dg-date num">{md(r.signal_date)}</span>
                <Link href={`/stock/${r.code}?tab=strategy`} className="dg-name">
                  {r.name} <span className="muted num">{r.code}</span>
                </Link>
                <span className="dg-detail">{r.detail}</span>
              </li>
            ))}
            {fresh.map(({ s, a }) => (
              <li key={`${s.code}-${a.rule}`}>
                <span className={`dg-kind k-fin-${a.severity}`}>
                  <span aria-hidden>!</span>
                  {a.severity === "high" ? "財報警示" : "財報注意"}
                </span>
                <span className="dg-date num">{a.period}</span>
                <Link href={`/stock/${s.code}`} className="dg-name">
                  {s.name} <span className="muted num">{s.code}</span>
                </Link>
                <span className="dg-detail">{a.title}</span>
              </li>
            ))}
          </ul>
        )}
        {marketBottoms != null && marketBottoms > 0 && (
          <p className="dg-market">
            全市場最近 3 個交易日有 <b>{marketBottoms}</b> 檔出現落底訊號 <Link href="/screener?tab=bottom">看清單</Link>
          </p>
        )}
      </div>
    </section>
  );
}
