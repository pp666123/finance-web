import PageHeader from "@/components/ui/PageHeader";
import NotifySettings from "@/components/settings/NotifySettings";
import CrawlPanel from "@/components/settings/CrawlPanel";
import { getBottomScope, getNotifyTypes, holdingCodes, lineConfigured } from "@/lib/notify/settings";
import { cachedMarketBottomStats } from "@/lib/signals/bottom";
import { getCompany, getStats } from "@/lib/data/queries";

export const dynamic = "force-dynamic";
export const metadata = { title: "設定｜台股財報速查" };

export default function SettingsPage() {
  const stats = getStats();
  const holdings = holdingCodes().map((code) => ({ code, name: getCompany(code)?.name ?? null }));
  return (
    <>
      <PageHeader title="設定" lede="要通知哪些訊號、資料更新到哪一天。" />
      <NotifySettings
        initial={{ configured: lineConfigured(), types: getNotifyTypes(), scope: getBottomScope() }}
        holdings={holdings}
        market={cachedMarketBottomStats()}
      />
      <section className="panel section" aria-labelledby="db-h">
        <div className="panel-head">
          <h2 id="db-h">資料</h2>
          <span className="sub">全部存在 data\stock.db；排程每天收盤後補抓股價與法人，每週一、四晚上更新月營收與季報</span>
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
            <CrawlPanel />
          </div>
        </div>
      </section>
    </>
  );
}
