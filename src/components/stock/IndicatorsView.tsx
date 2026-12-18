import { fmtNum, fmtPct, fmtYi, trendClass } from "@/lib/format";
import type { FactorRow } from "@/lib/strategy/factors";
import type { Indicators, Momentum } from "@/lib/data/queries";
import Info from "@/components/ui/Info";
import ScoreCard from "@/components/stock/ScoreCard";

interface Item {
  name: string;
  value: React.ReactNode;
  how: string;
}

function Group({ title, items }: { title: string; items: Item[] }) {
  return (
    <section className="panel section">
      <div className="panel-head">
        <h2>{title}</h2>
      </div>
      <dl className="ind-list">
        {items.map((it) => (
          <div key={it.name} className="ind-row">
            <dt>
              {it.name}
              <Info label={it.name} text={it.how} />
            </dt>
            <dd className="num">{it.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

const pctVal = (v: number | null, sign = false) =>
  v == null ? "—" : <span className={sign ? trendClass(v) : ""}>{fmtPct(v, 2, sign)}</span>;
const times = (v: number | null) => (v == null ? "—" : `${fmtNum(v)} 倍`);

const lots = (v: number | null) =>
  v == null ? "—" : <span className={trendClass(v)}>{`${v > 0 ? "+" : ""}${Math.round(v).toLocaleString("zh-TW")} 張`}</span>;

export default function IndicatorsView({
  ind,
  mom,
  factor,
}: {
  ind: Indicators;
  mom: Momentum;
  factor?: FactorRow;
}) {
  const price = ind.quote?.close ?? null;
  const q = ind.latestQ;
  const ly = ind.sameQLastYear;

  return (
    <>
      {!ind.quote && (
        <p className="notice">
          還沒有股價資料，本益比相關指標算不出來。到首頁按「更新收盤價」，或執行 <code>npm run crawl -- quotes</code>。
        </p>
      )}
      {!ind.ttm && (
        <p className="notice">
          近四季 EPS 需要連續四季的季報，執行 <code>npm run crawl -- financials</code> 補齊。
        </p>
      )}

      <ScoreCard f={factor} />

      <Group
        title="估值"
        items={[
          {
            name: "收盤價",
            value: price == null ? "—" : (
              <>
                {fmtNum(price)} 元{" "}
                {ind.quote?.changePct != null && (
                  <span className={trendClass(ind.quote.changePct)}>({fmtPct(ind.quote.changePct)})</span>
                )}
              </>
            ),
            how: ind.quote ? `${ind.quote.date} 收盤` : "尚未抓取",
          },
          {
            name: "本益比",
            value: times(ind.pe),
            how:
              ind.ttm && ind.ttm.eps <= 0
                ? "近四季 EPS 為負，本益比不適用"
                : "股價 ÷ 近四季 EPS",
          },
          {
            name: "近四季 EPS",
            value: ind.ttm ? `${fmtNum(ind.ttm.eps)} 元` : "—",
            how: ind.ttm ? ind.ttm.label : "需要連續四季資料",
          },
          { name: "盈餘殖利率", value: pctVal(ind.earningsYield), how: "近四季 EPS ÷ 股價，本益比的倒數" },
          {
            name: "本益成長比 PEG",
            value: ind.peg == null ? "—" : fmtNum(ind.peg),
            how: "本益比 ÷ 今年累計 EPS 成長率；成長率為負時不計算",
          },
          {
            name: "市值（估）",
            value: ind.marketCap == null ? "—" : `${fmtYi(ind.marketCap, 0)} 億`,
            how: "股價 × 推估股數（歸屬母公司淨利 ÷ EPS）",
          },
          { name: "股價營收比", value: times(ind.ps), how: "市值（估）÷ 近四季營收" },
        ]}
      />

      {ind.peBands.length > 0 && (
        <section className="panel section">
          <div className="panel-head">
            <h2>
              不同本益比對應的股價
              <Info
                label="本益比股價"
                text={
                  <>
                    近四季 EPS {fmtNum(ind.ttm?.eps)} 元 × 本益比。
                    {price != null && ind.pe != null &&
                      ` 目前股價 ${fmtNum(price)} 元，約 ${fmtNum(ind.pe, 1)} 倍。`}
                    灰底是股價已超過的價位。
                  </>
                }
              />
            </h2>
          </div>
          <div className="pe-bands">
            {ind.peBands.map((b) => {
              const here = price != null && price >= b.price;
              return (
                <div key={b.pe} className={`pe-band${here ? " reached" : ""}`}>
                  <span className="muted">{b.pe} 倍</span>
                  <b className="num">{fmtNum(b.price)}</b>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <Group
        title="獲利能力"
        items={[
          {
            name: "毛利率",
            value: pctVal(q?.gross_margin ?? null),
            how: q ? `${q.label} 單季；去年同季 ${ly?.gross_margin == null ? "—" : fmtPct(ly.gross_margin, 2, false)}` : "—",
          },
          {
            name: "營業利益率",
            value: pctVal(q?.operating_margin ?? null),
            how: q ? `${q.label} 單季；去年同季 ${ly?.operating_margin == null ? "—" : fmtPct(ly.operating_margin, 2, false)}` : "—",
          },
          {
            name: "稅後淨利率",
            value: pctVal(q?.net_margin ?? null),
            how: q ? `${q.label} 單季；去年同季 ${ly?.net_margin == null ? "—" : fmtPct(ly.net_margin, 2, false)}` : "—",
          },
          { name: "近四季毛利率", value: pctVal(ind.ttm?.grossMargin ?? null), how: "近四季營業毛利 ÷ 近四季營收" },
          { name: "近四季營益率", value: pctVal(ind.ttm?.operatingMargin ?? null), how: "近四季營業利益 ÷ 近四季營收" },
          { name: "近四季淨利率", value: pctVal(ind.ttm?.netMargin ?? null), how: "近四季稅後淨利 ÷ 近四季營收" },
        ]}
      />

      {mom.days < 2 ? (
        <p className="notice">
          股價動能與法人籌碼需要歷史股價，執行 <code>npm run crawl -- daily</code> 抓近一年資料。
        </p>
      ) : (
        <>
          <Group
            title="股價動能"
            items={[
              { name: "近 5 日漲跌", value: pctVal(mom.ret5, true), how: "最新收盤價對比 5 個交易日前（未還原除權息）" },
              { name: "近 20 日漲跌", value: pctVal(mom.ret20, true), how: "約一個月" },
              { name: "近 60 日漲跌", value: pctVal(mom.ret60, true), how: "約一季" },
              { name: "近 120 日漲跌", value: pctVal(mom.ret120, true), how: "約半年" },
              {
                name: "距一年高點",
                value: pctVal(mom.fromHigh, true),
                how: `資料期間最高收盤 ${fmtNum(mom.high)} 元（共 ${mom.days} 個交易日）`,
              },
              {
                name: "股價 vs 均線",
                value:
                  price == null || mom.ma20 == null ? (
                    "—"
                  ) : (
                    <span>
                      <span className={trendClass(price - mom.ma20)}>{price >= mom.ma20 ? "站上" : "跌破"} 月線</span>
                      {mom.ma60 != null && (
                        <span className={trendClass(price - mom.ma60)}>，{price >= mom.ma60 ? "站上" : "跌破"} 季線</span>
                      )}
                    </span>
                  ),
                how: `月線（20 日均價）${fmtNum(mom.ma20)}，季線（60 日均價）${fmtNum(mom.ma60)}`,
              },
              {
                name: "量比",
                value: mom.volRatio == null ? "—" : `${fmtNum(mom.volRatio)} 倍`,
                how: "最新成交量 ÷ 前 20 日平均量；2 倍以上代表爆量",
              },
            ]}
          />
          <Group
            title="法人籌碼"
            items={
              mom.instDays === 0
                ? [{ name: "三大法人", value: "—", how: "還沒有法人資料，執行 npm run crawl -- daily --insti" }]
                : [
                    { name: "外資近 5 日", value: lots(mom.foreign5), how: "外資（不含外資自營商）買賣超合計" },
                    { name: "外資近 20 日", value: lots(mom.foreign20), how: "約一個月" },
                    { name: "投信近 5 日", value: lots(mom.trust5), how: "投信買賣超合計" },
                    { name: "投信近 20 日", value: lots(mom.trust20), how: "投信連續買超常被視為「認養」" },
                    { name: "三大法人近 20 日", value: lots(mom.inst20), how: "外資＋投信＋自營商" },
                    {
                      name: "近 10 日買超天數",
                      value:
                        mom.foreignBuyDays10 == null ? "—" : `外資 ${mom.foreignBuyDays10} 天，投信 ${mom.trustBuyDays10} 天`,
                      how: "最近 10 個交易日中，買超的天數",
                    },
                  ]
            }
          />
        </>
      )}

      <Group
        title="成長"
        items={[
          { name: "今年累計 EPS 成長", value: pctVal(ind.epsGrowth, true), how: "今年累計 EPS 對比去年同期" },
          {
            name: "單季 EPS 年增",
            value:
              q?.eps != null && ly?.eps != null && ly.eps !== 0
                ? pctVal(((q.eps - ly.eps) / Math.abs(ly.eps)) * 100, true)
                : "—",
            how: q ? `${q.label} ${fmtNum(q.eps)} 元 vs 去年同季 ${fmtNum(ly?.eps)} 元` : "—",
          },
          { name: "最新月營收年增", value: pctVal(ind.revenue.latestYoy, true), how: ind.revenue.label ?? "—" },
          { name: "今年累計營收年增", value: pctVal(ind.revenue.cumYoy, true), how: "今年累計營收對比去年同期" },
          { name: "近 3 個月營收年增", value: pctVal(ind.revenue.m3Yoy, true), how: "近 3 個月合計對比去年同期，比單月穩定" },
          {
            name: "近 12 個月營收",
            value: ind.revenue.ttm == null ? "—" : `${fmtYi(ind.revenue.ttm)} 億`,
            how: `年增 ${ind.revenue.ttmYoy == null ? "—" : fmtPct(ind.revenue.ttmYoy)}`,
          },
          {
            name: "月營收連續年增",
            value:
              ind.revenue.yoyStreak === 0 ? (
                "—"
              ) : (
                <span className={trendClass(ind.revenue.yoyStreak)}>
                  {ind.revenue.yoyStreak > 0
                    ? `連續 ${ind.revenue.yoyStreak} 個月年增`
                    : `連續 ${-ind.revenue.yoyStreak} 個月年減`}
                </span>
              ),
            how: "從最新月份往回數",
          },
        ]}
      />
    </>
  );
}
