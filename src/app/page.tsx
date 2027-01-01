import Link from "@/components/ui/Link";
import SearchBox from "@/components/ui/SearchBox";
import PeriodPicker from "@/components/home/PeriodPicker";
import TodayDigest from "@/components/home/TodayDigest";
import { EpsLevelTable, EpsRankTable, RevenueRankTable } from "@/components/screener/RankTables";
import { getRankDefault } from "@/lib/data/dataSettings";
import { getAlertBoard } from "@/lib/signals/financeAlerts";
import { marketBottomList } from "@/lib/signals/bottom";
import { latestSignalDate, listSignals } from "@/lib/notify/signals";
import { epsLevelRanking, epsRanking, finPeriods, revenuePeriods, revenueRanking } from "@/lib/data/queries";

export const dynamic = "force-dynamic";

type Tab = "revenue" | "epsrank" | "eps";
const TABS: { key: Tab; label: string }[] = [
  { key: "revenue", label: "月營收" },
  { key: "epsrank", label: "EPS 排行" },
  { key: "eps", label: "EPS 年增" },
];

const yq = (p: { year: number; quarter: number }) => `${p.year}Q${p.quarter}`;
const ym = (p: { year: number; month: number }) => `${p.year}-${String(p.month).padStart(2, "0")}`;

/** 最新月份下面的說明：下一個月的營收什麼時候公布（法定次月 10 日前） */
function nextRevenueNote(latest: { year: number; month: number }) {
  const next = new Date(latest.year, latest.month, 1);
  const due = new Date(next.getFullYear(), next.getMonth() + 1, 10);
  const label = `${next.getMonth() + 1} 月營收`;
  const past = Date.now() > due.getTime() + 86400_000;
  return past ? `${label}應該已經公布，可以到設定更新` : `${label}在 ${due.getFullYear()}/${due.getMonth() + 1}/${due.getDate()} 前公布`;
}

export default async function Home({ searchParams }: { searchParams: Promise<{ tab?: string; month?: string; quarter?: string }> }) {
  const { tab: tabParam, month: monthParam, quarter: quarterParam } = await searchParams;
  const tab: Tab = tabParam === "eps" ? "eps" : tabParam === "epsrank" ? "epsrank" : "revenue";

  const { stocks } = getAlertBoard();
  const signals = listSignals(3);
  const bottoms = marketBottomList(false);

  const periods = tab === "revenue" ? revenuePeriods() : [];
  // 先看網址指定的期間，再看設定頁的預設，都沒有資料就用最新
  const def = getRankDefault();
  const period = periods.find((p) => ym(p) === monthParam) ?? periods.find((p) => ym(p) === def.month) ?? periods[0];
  // 全部撈出來，表格在前端排序（營收 1 億以上約一千多家）
  const rows = period ? revenueRanking(period, "revenue", 100_000, 5000) : [];
  const quarters = tab === "revenue" ? [] : finPeriods().filter((p) => tab === "epsrank" || p.prev);
  const finPeriod = quarters.find((p) => yq(p) === quarterParam) ?? quarters.find((p) => yq(p) === def.quarter) ?? quarters[0];
  const isLatestQ = finPeriod === quarters[0];
  // 切換排行類型時，帶著目前選的期間
  const tabHref = (k: Tab) =>
    k === "revenue" ? (monthParam ? `/?month=${monthParam}` : "/") : `/?tab=${k}${quarterParam ? `&quarter=${quarterParam}` : ""}${monthParam ? `&month=${monthParam}` : ""}`;
  const epsRows = finPeriod && tab === "eps" ? epsRanking(finPeriod, 5000) : [];
  const epsLevelRows = finPeriod && tab === "epsrank" ? epsLevelRanking(finPeriod) : [];
  const year = new Date().getFullYear();

  return (
    <>
      <section className="home-head">
        <h1>查一家公司的營收、獲利與買賣時機</h1>
        <p>輸入代號或名稱，看財報、籌碼和這檔專屬的買賣策略。資料存在你電腦裡的 SQLite，查詢不需要連網。</p>
        <SearchBox large autoFocus />
      </section>

      <TodayDigest signals={signals} stocks={stocks} marketBottoms={bottoms?.items.length ?? null} dataDate={latestSignalDate()} />

      <section className="panel section">
        <div className="panel-head">
          <h2>
            {tab === "epsrank"
              ? finPeriod
                ? `EPS 排行（${isLatestQ ? "最新 " : "到 "}${yq(finPeriod)}）`
                : "EPS 排行"
              : tab === "eps"
                ? finPeriod
                  ? `${finPeriod.year} 年前 ${finPeriod.quarter} 季 EPS vs 去年同期`
                  : "EPS 年增排行"
                : period
                  ? `${period.year} 年 ${period.month} 月營收排行`
                  : "月營收排行"}
          </h2>
          <span className="sub">
            {tab === "epsrank" ? `預設依近四季 EPS 排序，本益比是最新收盤價 ÷ ${isLatestQ ? "" : "那時的"}近四季 EPS，` : tab === "eps" ? "累計 EPS，" : "當月與去年同月營收都在 1 億元以上，"}
            點欄位標題可以切換升降冪
          </span>
          <nav className="tabs" aria-label="排行類型">
            {TABS.map((t) => (
              <Link key={t.key} href={tabHref(t.key)} aria-current={tab === t.key ? "page" : undefined} scroll={false}>
                {t.label}
              </Link>
            ))}
          </nav>
        </div>

        {tab === "revenue" && period && (
          <PeriodPicker
            param="month"
            periods={periods.map(ym)}
            current={ym(period)}
            note={`${period.n.toLocaleString("zh-TW")} 家已公布${period === periods[0] ? `；${nextRevenueNote(period)}` : ""}`}
          />
        )}
        {finPeriod && (
          <PeriodPicker param="quarter" tab={tab} periods={quarters.map(yq)} current={yq(finPeriod)} note={`${finPeriod.n.toLocaleString("zh-TW")} 家已公布`} />
        )}

        {tab === "epsrank" ? (
          epsLevelRows.length === 0 || !finPeriod ? (
            <div className="empty">
              <strong>還沒有季報資料</strong>
              執行 npm run crawl -- financials {year - 1}Q1 {year}Q4 抓季報。
            </div>
          ) : (
            <EpsLevelTable rows={epsLevelRows} period={finPeriod} />
          )
        ) : tab === "eps" ? (
          epsRows.length === 0 ? (
            <div className="empty">
              <strong>還沒有可以比較的季報</strong>
              需要今年和去年同一季的資料，執行 npm run crawl -- financials {year - 1}Q1 {year}Q4。
            </div>
          ) : (
            <EpsRankTable rows={epsRows} />
          )
        ) : rows.length === 0 ? (
          <div className="empty">
            <strong>{period ? "這個月沒有符合條件的公司" : "資料庫還是空的"}</strong>
            到 <Link href="/settings">設定 › 資料</Link> 更新月營收，或補抓指定期間。
          </div>
        ) : (
          <RevenueRankTable rows={rows} />
        )}
      </section>
    </>
  );
}
