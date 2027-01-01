import Link from "@/components/ui/Link";
import { FACTORS, type FactorRow, GROUP_LABEL, type Group } from "@/lib/strategy/factors";
import { fmtNum } from "@/lib/format";
import Info from "@/components/ui/Info";

const GROUPS: Group[] = ["value", "growth", "quality", "momentum", "chips"];

function Bar({ v }: { v: number | null }) {
  return (
    <span className="score-bar" aria-hidden>
      {v != null && <span style={{ width: `${Math.max(2, v)}%` }} />}
    </span>
  );
}

export default function ScoreCard({ f }: { f: FactorRow | undefined }) {
  if (!f) return null;
  const peers = f.industry && f.peer_count && f.peer_count >= 5;
  const market = <Link href={`/screener?tab=score&code=${f.code}`}>全市場第 {f.rank_in_market} 名</Link>;
  return (
    <section className="panel section">
      <div className="panel-head">
        <h2>
          綜合評分
          <Info
            label="綜合評分"
            text="每個因子先換算成在同產業的百分位（0–100，越高越好；本益比這類越低越好的已反轉），再平均成五類分數，綜合分數是五類的平均。同業少於 5 家時改和全市場比較。分數只代表相對位置，不是買賣建議。"
          />
        </h2>
        <span className="sub score-links">
          {f.score_total == null
            ? "資料不足（至少要 3 類有資料）"
            : peers
              ? (
                <>
                  <Link href={`/screener?tab=score&ind=${encodeURIComponent(f.industry!)}&code=${f.code}`}>
                    {f.industry} {f.peer_count} 家中第 {f.rank_in_industry} 名
                  </Link>
                  ，{market}
                </>
              )
              : market}
        </span>
      </div>
      {f.profit_falling === 1 && (
        <p className="notice pe-notice">
          <b>獲利從高點回落：</b>
          {f.falling_note}。本益比用近四季 EPS 計算，還包含高峰期的獲利，所以看起來會偏低，價值分數要保守看待。
        </p>
      )}
      <div className="score-grid">
        <div className="score-total">
          <span className="num">{f.score_total == null ? "—" : Math.round(f.score_total)}</span>
          <span className="muted">/ 100</span>
        </div>
        <dl className="score-list">
          {GROUPS.map((g) => {
            const v = f[`score_${g}`] as number | null;
            const detail = FACTORS.filter((x) => x.group === g).map((x) => {
              const raw = f[x.key] as number | null;
              const pr = f[`pr_${x.key}`] as number | null;
              return `${x.label}：${raw == null ? "無資料" : fmtNum(raw)}${pr == null ? "" : `（百分位 ${Math.round(pr)}）`}`;
            });
            return (
              <div key={g} className="score-row">
                <dt>
                  {GROUP_LABEL[g]}
                  <Info label={GROUP_LABEL[g]} text={detail.join("；")} />
                </dt>
                <dd>
                  <Bar v={v} />
                  <span className="num">{v == null ? "—" : Math.round(v)}</span>
                </dd>
              </div>
            );
          })}
        </dl>
      </div>
    </section>
  );
}
