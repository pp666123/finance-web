import PageHeader from "@/components/ui/PageHeader";
import NotifySettings from "@/components/settings/NotifySettings";
import { AutoUpdate, RankDefaults } from "@/components/settings/AutoUpdate";
import CrawlPanel from "@/components/settings/CrawlPanel";
import { getBottomScope, getNotifyTypes, holdingCodes, lineConfigured } from "@/lib/notify/settings";
import { cachedMarketBottomStats } from "@/lib/signals/bottom";
import { fmtYM, fmtYQ, latestQuarter, latestRevenueMonth, monthRange, quarterRange } from "@/lib/data/crawler";
import { dataSettingsView } from "@/lib/data/dataSettingsView";
import { getJob, getJobHistory } from "@/lib/data/jobs";
import { finPeriods, getCompany, getStats, revenuePeriods } from "@/lib/data/queries";

export const dynamic = "force-dynamic";
export const metadata = { title: "設定｜台股財報速查" };

export default function SettingsPage() {
  const stats = getStats();
  const holdings = holdingCodes().map((code) => ({ code, name: getCompany(code)?.name ?? null }));
  const view = dataSettingsView();
  // 補抓可以選的期間：2013 年到最近一個已公布的期間（新到舊）
  const months = monthRange({ year: 2013, month: 1 }, latestRevenueMonth()).reverse().map(fmtYM);
  const quarters = quarterRange({ year: 2013, quarter: 1 }, latestQuarter()).reverse().map(fmtYQ);
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return (
    <>
      <PageHeader title="設定" lede="要通知哪些訊號、什麼時候更新資料、首頁先看哪一期。" />
      <NotifySettings
        initial={{ configured: lineConfigured(), types: getNotifyTypes(), scope: getBottomScope() }}
        holdings={holdings}
        market={cachedMarketBottomStats()}
      />
      <section className="panel section" aria-labelledby="db-h">
        <div className="panel-head">
          <h2 id="db-h">資料</h2>
          <span className="sub">全部存在 data\stock.db</span>
        </div>
        <div className="panel-body set-data">
          <dl className="stat-list">
            <dt>公司數</dt>
            <dd>{stats.companies.toLocaleString()}</dd>
            <dt>月營收</dt>
            <dd>
              {stats.revenueRows.toLocaleString()} 筆<span className="muted">（{stats.revenueFrom ? `${stats.revenueFrom} ~ ${stats.revenueTo}` : "—"}）</span>
            </dd>
            <dt>季報</dt>
            <dd>
              {stats.financialRows.toLocaleString()} 筆<span className="muted">（{stats.finFrom ? `${stats.finFrom} ~ ${stats.finTo}` : "—"}）</span>
            </dd>
            <dt>收盤價</dt>
            <dd>{stats.quoteDate ?? "—"}</dd>
            <dt>上次更新</dt>
            <dd>{stats.lastCrawl ?? "—"}</dd>
          </dl>
          <div>
            <CrawlPanel initial={{ job: getJob(), history: getJobHistory() }} months={months} quarters={quarters} today={today} />
          </div>
        </div>
      </section>
      <AutoUpdate initial={view} />
      <RankDefaults initial={view} months={revenuePeriods().map(fmtYM)} quarters={finPeriods().map(fmtYQ)} />
    </>
  );
}
