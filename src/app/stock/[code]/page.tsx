import Link from "@/components/ui/Link";
import { notFound } from "next/navigation";
import { EpsChart, EpsCompareChart, MarginChart, PriceInstChart, RevenueChart } from "@/components/charts/Charts";
import { fmtNum, fmtPct, fmtYi, MARKET_NAME, toYi, trendClass } from "@/lib/format";
import ForecastPanel from "@/components/stock/ForecastPanel";
import { HoldingToggle } from "@/components/watchlist/Holdings";
import { isHolding } from "@/lib/data/portfolio";
import IndicatorsView from "@/components/stock/IndicatorsView";
import NewsPanel from "@/components/stock/NewsPanel";
import PePanel from "@/components/stock/PePanel";
import StatementPanel from "@/components/stock/StatementPanel";
import StockNotes from "@/components/stock/StockNotes";
import StockStrategy from "@/components/stock/strategy/StockStrategy";
import { ChipDropsView, ChipProfileView } from "@/components/stock/ChipProfile";
import ChipVerdict from "@/components/stock/ChipVerdict";
import InstFlow from "@/components/stock/InstFlow";
import StockDividends from "@/components/stock/StockDividends";
import { getDividends } from "@/lib/data/dividends";
import { analyzeStockChips } from "@/lib/signals/chipProfile";
import { getStockNote, listStockQa } from "@/lib/ai/stockNotes";
import { listTheses } from "@/lib/ai/theses";
import { getFactor } from "@/lib/strategy/factors";
import { getForecastHistory, getForecasts } from "@/lib/ai/forecast";
import { getNews, newsAgeMinutes } from "@/lib/data/news";
import { getStatements } from "@/lib/data/statements";
import { getPeState } from "@/lib/data/peNotes";
import { getChipState } from "@/lib/data/chipVerdict";
import {
  epsYoy,
  getCompany,
  getIndicators,
  getLatestQuote,
  getMomentum,
  getPriceInst,
  getQuarterly,
  getRevenue,
} from "@/lib/data/queries";

const fmtDiff = (v: number | null) => (v == null ? "—" : `${v > 0 ? "+" : ""}${fmtNum(v)}`);

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const c = getCompany(code);
  return { title: c ? `${c.code} ${c.name}｜台股財報速查` : "找不到公司" };
}

function Trend({ v, digits = 1 }: { v: number | null; digits?: number }) {
  return <b className={trendClass(v)}>{fmtPct(v, digits)}</b>;
}

export default async function StockPage({
  params,
  searchParams,
}: {
  params: Promise<{ code: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { code } = await params;
  const { tab: tabParam } = await searchParams;
  // 舊網址的分頁名稱：指標、法人預估 → 估值；新聞、AI 問答 → 新聞與筆記
  const OLD: Record<string, string> = { indicators: "value", forecast: "value", news: "notes", ask: "notes", chip: "chips" };
  const TABS = [
    { key: "data", label: "財報" },
    { key: "value", label: "估值" },
    { key: "pe", label: "本益比" },
    { key: "dividends", label: "股利" },
    { key: "chips", label: "籌碼" },
    { key: "verdict", label: "籌碼判定" },
    { key: "strategy", label: "買賣策略" },
    { key: "notes", label: "新聞與筆記" },
  ] as const;
  type TabKey = (typeof TABS)[number]["key"];
  const want = OLD[tabParam ?? ""] ?? tabParam;
  const tab: TabKey = TABS.some((t) => t.key === want) ? (want as TabKey) : "data";
  const company = getCompany(code.toUpperCase());
  if (!company) notFound();
  const quote = getLatestQuote(company.code);
  const priceInst = tab === "chips" ? getPriceInst(company.code, 250) : [];
  const chips = tab === "chips" ? analyzeStockChips(company.code) : null;
  const holding = isHolding(company.code);
  const verdict = tab === "verdict" ? getChipState(company.code) : null;
  const pe = tab === "pe" ? getPeState(company.code) : null;

  // 新聞：先顯示已存的新聞；第一次打開或超過 3 小時，由畫面在背景抓最新的（不讓整頁等網路）
  const newsAge = tab === "notes" ? newsAgeMinutes(company.code) : null;
  const newsStale = tab === "notes" && (newsAge == null || newsAge > 180);

  const revenue = getRevenue(company.code);
  const quarters = getQuarterly(company.code);
  const lastRev = revenue.at(-1);
  const lastQ = [...quarters].reverse().find((q) => q.eps != null);

  const revChart = revenue.slice(-36).map((r) => ({
    label: `${r.year}/${String(r.month).padStart(2, "0")}`,
    revenue: toYi(r.revenue),
    yoy: r.yoy,
  }));
  const qChart = quarters.slice(-16).map((q) => ({
    label: q.label,
    eps: q.eps,
    gross_margin: q.gross_margin,
    operating_margin: q.operating_margin,
  }));
  const hasMargin = qChart.some((q) => q.gross_margin != null);
  const yoy = epsYoy(quarters);

  // 近四季 EPS 合計
  const last4 = quarters.filter((q) => q.eps != null).slice(-4);
  const ttmEps = last4.length === 4 ? last4.reduce((s, q) => s + (q.eps ?? 0), 0) : null;

  return (
    <>
      <header className="masthead">
        <div className="name-line">
          <h1 data-stock-name={company.name}>{company.name}</h1>
          <span className="code-tag">{company.code}</span>
          {quote?.close != null && (
            <span className="price-tag num">
              {fmtNum(quote.close)}
              {quote.change != null && (
                <span className={trendClass(quote.change)}>
                  {" "}
                  {quote.change > 0 ? "▲" : quote.change < 0 ? "▼" : ""}
                  {Math.abs(quote.change).toFixed(2)}
                  {quote.close - quote.change !== 0 && (
                    <>
                      {" "}（{quote.change > 0 ? "+" : quote.change < 0 ? "-" : ""}
                      {Math.abs((quote.change / (quote.close - quote.change)) * 100).toFixed(2)}%）
                    </>
                  )}
                </span>
              )}
              <span className="muted"> {quote.date.slice(5).replace("-", "/")} 收盤</span>
            </span>
          )}
          <HoldingToggle code={company.code} initial={holding} />
        </div>
        <p className="meta">
          {[company.market ? MARKET_NAME[company.market] : null, company.industry].filter(Boolean).join("，")}
        </p>
        {(lastRev || lastQ) && (
          <p className="summary">
            {lastRev && (
              <>
                {lastRev.year} 年 {lastRev.month} 月營收 <b>{fmtYi(lastRev.revenue)}</b> 億元，年增 <Trend v={lastRev.yoy} />
                ，月增 <Trend v={lastRev.mom} />；今年累計年增 <Trend v={lastRev.cum_yoy} />。
              </>
            )}
            {lastQ && (
              <>
                {" "}
                {lastQ.label} 單季 EPS <b>{fmtNum(lastQ.eps)}</b> 元
                {lastQ.gross_margin != null && (
                  <>
                    ，毛利率 <b>{fmtNum(lastQ.gross_margin)}%</b>
                  </>
                )}
                {ttmEps != null && (
                  <>
                    ，近四季 EPS 合計 <b>{fmtNum(ttmEps)}</b> 元
                  </>
                )}
                。
              </>
            )}
          </p>
        )}
        <nav className="page-tabs" aria-label="個股分頁">
          {TABS.map((t) => (
            <Link
              key={t.key}
              href={t.key === "data" ? `/stock/${company.code}` : `/stock/${company.code}?tab=${t.key}`}
              aria-current={tab === t.key ? "page" : undefined}
              scroll={false}
            >
              {t.label}
            </Link>
          ))}
        </nav>
      </header>

      {tab === "value" ? (
        <>
          <IndicatorsView ind={getIndicators(company.code)} mom={getMomentum(company.code)} factor={getFactor(company.code)} />
          <ForecastPanel
            code={company.code}
            price={quote?.close ?? null}
            initial={getForecasts(company.code)}
            initialHistory={getForecastHistory(company.code)}
          />
        </>
      ) : pe ? (
        <PePanel
          key={company.code}
          code={company.code}
          initial={pe.versions}
          fileError={pe.error}
          price={quote?.close ?? null}
          ttmEps={ttmEps}
        />
      ) : tab === "dividends" ? (
        <StockDividends code={company.code} initial={getDividends(company.code)} />
      ) : tab === "strategy" ? (
        <StockStrategy code={company.code} name={company.name} inHoldings={holding} />
      ) : tab === "notes" ? (
        <div className="notes-grid">
          <NewsPanel code={company.code} initial={getNews(company.code)} autoRefresh={newsStale} />
          <StockNotes
            code={company.code}
            name={company.name}
            initialNote={getStockNote(company.code)}
            initialQa={listStockQa(company.code)}
            initialTheses={listTheses(company.code)}
          />
        </div>
      ) : verdict ? (
        <ChipVerdict
          key={company.code}
          code={company.code}
          initial={verdict.versions}
          fileError={verdict.error}
          latestDate={quote?.date ?? null}
        />
      ) : tab === "chips" ? (
        <>
          {priceInst.length >= 2 && (
            <section className="panel section" aria-labelledby="px-h">
              <div className="panel-head">
                <h2 id="px-h">股價與法人</h2>
                <span className="sub">近 {priceInst.length} 個交易日</span>
                <div className="legend">
                  <span><i style={{ background: "var(--ink)", height: 2 }} />收盤價</span>
                  <span><i style={{ background: "var(--up)", opacity: 0.55 }} />法人買超</span>
                  <span><i style={{ background: "var(--down)", opacity: 0.55 }} />法人賣超（右軸，張）</span>
                </div>
              </div>
              <div className="chart-box">
                <PriceInstChart data={priceInst.map((p) => ({ date: p.date, close: p.close, total: p.total }))} />
              </div>
            </section>
          )}
          <section className="panel section" aria-labelledby="if-h">
            <div className="panel-head">
              <h2 id="if-h">三大法人買賣超</h2>
              <span className="sub">外資、投信、自營商各自的動向</span>
            </div>
            <div className="panel-body">
              <InstFlow data={priceInst} />
            </div>
          </section>
          {chips ? (
            <>
              <section className="panel section" aria-labelledby="cp-h">
                <div className="panel-head">
                  <h2 id="cp-h">籌碼特性</h2>
                  <span className="sub">法人在這檔的份量，以及股價跟不跟著法人走（{chips.from} ～ {chips.to}）</span>
                </div>
                <div className="panel-body">
                  <ChipProfileView a={chips} />
                </div>
              </section>
              <section className="panel section" aria-labelledby="cd-h">
                <div className="panel-head">
                  <h2 id="cd-h">跌很兇的時候，該不該撿？</h2>
                  <span className="sub">用這檔過去每一次急跌、之後 20 天的表現來回答</span>
                </div>
                <div className="panel-body">
                  <ChipDropsView a={chips} />
                </div>
              </section>
              <p className="muted st-foot">
                想把這些變成實際的進出規則？到 <Link href={`/stock/${company.code}?tab=strategy`}>買賣策略</Link>，買點規則裡的「急跌法人沒賣」「急跌後法人確認」就是用這些資料挑出來的。
              </p>
            </>
          ) : (
            <div className="empty">股價資料不足（至少要 60 個交易日），沒辦法分析籌碼。</div>
          )}
        </>
      ) : (
      <>
      <section className="panel section" aria-labelledby="rev-h">
        <div className="panel-head">
          <h2 id="rev-h">月營收</h2>
          <span className="sub">近 {revChart.length} 個月，單位億元</span>
          <div className="legend">
            <span><i style={{ background: "var(--rev)" }} />營收</span>
            <span><i style={{ background: "var(--up)", height: 2 }} />年增率（右軸）</span>
          </div>
        </div>
        {revChart.length ? (
          <div className="chart-box">
            <RevenueChart data={revChart} />
          </div>
        ) : (
          <div className="empty">還沒有這家公司的月營收。到首頁按「更新最新月營收」或執行 npm run crawl -- revenue。</div>
        )}
        {revenue.length > 0 && (
          <details className="table-toggle">
            <summary>看月營收明細（{revenue.length} 個月）</summary>
            <div className="table-scroll">
              <table className="data">
                <thead>
                  <tr>
                    <th>年月</th>
                    <th>營收（億）</th>
                    <th>月增</th>
                    <th>年增</th>
                    <th>累計營收（億）</th>
                    <th>累計年增</th>
                    <th className="left">備註</th>
                  </tr>
                </thead>
                <tbody>
                  {[...revenue].reverse().map((r) => (
                    <tr key={`${r.year}-${r.month}`}>
                      <td className="num">{`${r.year}/${String(r.month).padStart(2, "0")}`}</td>
                      <td className="num">{fmtYi(r.revenue)}</td>
                      <td className={`num ${trendClass(r.mom)}`}>{fmtPct(r.mom)}</td>
                      <td className={`num ${trendClass(r.yoy)}`}>{fmtPct(r.yoy)}</td>
                      <td className="num">{fmtYi(r.cum_revenue)}</td>
                      <td className={`num ${trendClass(r.cum_yoy)}`}>{fmtPct(r.cum_yoy)}</td>
                      <td className="left muted" style={{ whiteSpace: "normal", minWidth: 160 }}>{r.note ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </section>

      {yoy && (
        <section className="panel section" aria-labelledby="yoy-h">
          <div className="panel-head">
            <h2 id="yoy-h">
              EPS：{yoy.year} 年 vs {yoy.year - 1} 年
            </h2>
            <span className="sub">單季 EPS，單位元</span>
            <div className="legend">
              <span><i style={{ background: "var(--muted)", opacity: 0.45 }} />{yoy.year - 1} 年</span>
              <span><i style={{ background: "var(--eps)" }} />{yoy.year} 年</span>
            </div>
          </div>
          <div className="panel-body" style={{ paddingBottom: 0 }}>
            <p style={{ margin: 0, fontSize: 16 }}>
              {yoy.year} 年前 {yoy.lastQuarter} 季累計 EPS <b className="num">{fmtNum(yoy.ytd.cur)}</b> 元，
              {yoy.ytd.prev == null ? (
                <span className="muted">缺少 {yoy.year - 1} 年同期資料，執行 npm run crawl -- financials {yoy.year - 1}Q1 {yoy.year - 1}Q4 補上。</span>
              ) : (
                <>
                  去年同期 <b className="num">{fmtNum(yoy.ytd.prev)}</b> 元，差異{" "}
                  <b className={`num ${trendClass(yoy.ytd.diff)}`}>{fmtDiff(yoy.ytd.diff)}</b> 元（
                  <b className={`num ${trendClass(yoy.ytd.growth)}`}>{fmtPct(yoy.ytd.growth, 1)}</b>）。
                </>
              )}
            </p>
          </div>
          <div className="two-col" style={{ gap: 0, alignItems: "center" }}>
            <div className="chart-box short">
              <EpsCompareChart
                year={yoy.year}
                data={yoy.quarters.map((q) => ({ label: `Q${q.quarter}`, cur: q.cur, prev: q.prev }))}
              />
            </div>
            <div className="table-scroll" style={{ padding: "0 18px 16px" }}>
              <table className="data">
                <thead>
                  <tr>
                    <th>季度</th>
                    <th>{yoy.year - 1} 年</th>
                    <th>{yoy.year} 年</th>
                    <th>差異</th>
                    <th>成長率</th>
                  </tr>
                </thead>
                <tbody>
                  {yoy.quarters.map((q) => (
                    <tr key={q.quarter}>
                      <td className="num">Q{q.quarter}</td>
                      <td className="num muted">{fmtNum(q.prev)}</td>
                      <td className="num">{fmtNum(q.cur)}</td>
                      <td className={`num ${trendClass(q.diff)}`}>{fmtDiff(q.diff)}</td>
                      <td className={`num ${trendClass(q.growth)}`}>{fmtPct(q.growth, 1)}</td>
                    </tr>
                  ))}
                  <tr style={{ fontWeight: 700 }}>
                    <td>前 {yoy.lastQuarter} 季累計</td>
                    <td className="num muted">{fmtNum(yoy.ytd.prev)}</td>
                    <td className="num">{fmtNum(yoy.ytd.cur)}</td>
                    <td className={`num ${trendClass(yoy.ytd.diff)}`}>{fmtDiff(yoy.ytd.diff)}</td>
                    <td className={`num ${trendClass(yoy.ytd.growth)}`}>{fmtPct(yoy.ytd.growth, 1)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      <div className="two-col section">
        <section className="panel" aria-labelledby="eps-h">
          <div className="panel-head">
            <h2 id="eps-h">每股盈餘 EPS</h2>
            <span className="sub">單季，單位元</span>
          </div>
          {qChart.length ? (
            <div className="chart-box short">
              <EpsChart data={qChart} />
            </div>
          ) : (
            <div className="empty">還沒有季報資料。執行 npm run crawl -- financials 抓取。</div>
          )}
        </section>

        <section className="panel" aria-labelledby="gm-h">
          <div className="panel-head">
            <h2 id="gm-h">毛利率</h2>
            <div className="legend">
              <span><i style={{ background: "var(--margin)" }} />毛利率</span>
              <span><i style={{ background: "var(--muted)", height: 2 }} />營益率</span>
            </div>
          </div>
          {hasMargin ? (
            <div className="chart-box short">
              <MarginChart data={qChart} />
            </div>
          ) : (
            <div className="empty">
              {qChart.length ? "金融業的損益表沒有營業毛利項目。" : "還沒有季報資料。"}
            </div>
          )}
        </section>
      </div>

      {quarters.length > 0 && <StatementPanel key={company.code} code={company.code} initial={getStatements(company.code, quote?.close ?? null)} />}

      {quarters.length > 0 && (
        <section className="panel section" aria-labelledby="q-h">
          <div className="panel-head">
            <h2 id="q-h">季度損益</h2>
            <span className="sub">單季值由年初累計數相減而得，金額單位億元</span>
          </div>
          <div className="table-scroll">
            <table className="data">
              <thead>
                <tr>
                  <th>季度</th>
                  <th>營收</th>
                  <th>營業毛利</th>
                  <th>毛利率</th>
                  <th>營業利益</th>
                  <th>營益率</th>
                  <th>稅後淨利</th>
                  <th>EPS</th>
                  <th>累計 EPS</th>
                </tr>
              </thead>
              <tbody>
                {[...quarters].reverse().map((q) => (
                  <tr key={q.label}>
                    <td className="num">{q.label}</td>
                    <td className="num">{fmtYi(q.revenue)}</td>
                    <td className="num">{fmtYi(q.gross_profit)}</td>
                    <td className="num">{q.gross_margin == null ? "—" : `${fmtNum(q.gross_margin)}%`}</td>
                    <td className="num">{fmtYi(q.operating_income)}</td>
                    <td className="num">{q.operating_margin == null ? "—" : `${fmtNum(q.operating_margin)}%`}</td>
                    <td className="num">{fmtYi(q.net_income)}</td>
                    <td className={`num ${trendClass(q.eps)}`}>{fmtNum(q.eps)}</td>
                    <td className="num muted">{fmtNum(q.eps_cum)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      </>
      )}

    </>
  );
}
