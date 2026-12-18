import Link from "next/link";
import SearchBox from "@/components/ui/SearchBox";
import TodayDigest from "@/components/home/TodayDigest";
import { EpsLevelTable, EpsRankTable, RevenueRankTable } from "@/components/screener/RankTables";
import { getAlertBoard } from "@/lib/signals/financeAlerts";
import { marketBottomList } from "@/lib/signals/bottom";
import { latestSignalDate, listSignals } from "@/lib/notify/signals";
import { epsLevelRanking, epsRanking, latestFinPeriod, latestRevenuePeriod, revenueRanking } from "@/lib/data/queries";

export const dynamic = "force-dynamic";

type Tab = "revenue" | "epsrank" | "eps";
const TABS: { key: Tab; label: string; href: string }[] = [
  { key: "revenue", label: "月營收", href: "/" },
  { key: "epsrank", label: "EPS 排行", href: "/?tab=epsrank" },
  { key: "eps", label: "EPS 年增", href: "/?tab=eps" },
];

export default async function Home({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: tabParam } = await searchParams;
  const tab: Tab = tabParam === "eps" ? "eps" : tabParam === "epsrank" ? "epsrank" : "revenue";

  const { stocks } = getAlertBoard();
  const signals = listSignals(3);
  const bottoms = marketBottomList(false);

  const period = tab === "revenue" ? latestRevenuePeriod() : undefined;
  // 全部撈出來，表格在前端排序（營收 1 億以上約一千多家）
  const rows = period ? revenueRanking(period, "revenue", 100_000, 5000) : [];
  const finPeriod = tab === "eps" || tab === "epsrank" ? latestFinPeriod() : undefined;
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
                ? `EPS 排行（最新 ${finPeriod.year}Q${finPeriod.quarter}）`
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
            {tab === "epsrank" ? "預設依近四季 EPS 排序，本益比用最新收盤價，" : tab === "eps" ? "累計 EPS，" : "當月與去年同月營收都在 1 億元以上，"}
            點欄位標題可以切換升降冪
          </span>
          <nav className="tabs" aria-label="排行類型">
            {TABS.map((t) => (
              <Link key={t.key} href={t.href} aria-current={tab === t.key ? "page" : undefined} scroll={false}>
                {t.label}
              </Link>
            ))}
          </nav>
        </div>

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
            <strong>資料庫還是空的</strong>
            到 <Link href="/settings">設定 › 資料</Link> 按「更新最新月營收」，或在終端機執行 npm run crawl 抓完整歷史。
          </div>
        ) : (
          <RevenueRankTable rows={rows} />
        )}
      </section>
    </>
  );
}
