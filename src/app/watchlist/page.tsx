import Link from "@/components/ui/Link";
import PageHeader from "@/components/ui/PageHeader";
import Info from "@/components/ui/Info";
import WatchList from "@/components/watchlist/WatchList";
import { HoldingAdd } from "@/components/watchlist/Holdings";
import { getAlertBoard, type StockHealth } from "@/lib/signals/financeAlerts";
import { listSignals } from "@/lib/notify/signals";

export const dynamic = "force-dynamic";
export const metadata = { title: "自選股｜台股財報速查" };

const RULES =
  "財報警示：月營收年減、近 3 月年減、年增率連 3 月放緩、創 12 個月新低、累計年減；EPS 轉虧、持續虧損、單季或累計年減；毛利率年減 2 個百分點以上、營益率年減 3 個百分點以上；本業虧損靠業外、獲利過半來自業外等。都和去年同期比，避免淡旺季誤判。買點、賣點用每檔自己在「買賣策略」選的規則；落底是全部股票同一套公式。";

/** 依檔數寫出自然的一句話 */
function lede(stocks: StockHealth[], c: { total: number; high: number; mid: number }) {
  if (!stocks.length) return "還沒有自選股。加入後，每天收盤會檢查它們的買點、賣點、落底與財報，亮燈時通知你。";
  const att = stocks.filter((s) => s.level === "high" || s.level === "mid");
  if (att.length === 0) return `${c.total} 檔自選股的財報指標都沒有轉弱。`;
  if (att.length <= 3) {
    const names = (lv: string) => att.filter((s) => s.level === lv).map((s) => s.name).join("、");
    const parts = [c.high ? `${names("high")}財報出現警示` : "", c.mid ? `${names("mid")}需要注意` : ""].filter(Boolean);
    const rest = c.total - att.length;
    return `${parts.join("，")}${rest > 0 ? `；其餘 ${rest} 檔正常` : ""}。`;
  }
  return `${c.total} 檔自選股中，${[c.high ? `${c.high} 檔財報出現警示` : "", c.mid ? `${c.mid} 檔需要注意` : ""].filter(Boolean).join("、")}。`;
}

export default function WatchlistPage() {
  const { stocks, counts } = getAlertBoard();
  // 這頁只讀資料庫。掃描買賣點（要重跑每檔的最佳規則，一次 2～5 秒）交給每日排程
  // （npm run crawl -- signals）、加入自選股和改規則時，不在打開頁面時做。
  const latestRev = stocks.map((s) => s.revPeriod).filter(Boolean).sort().at(-1);
  const latestQ = stocks.map((s) => s.qPeriod).filter(Boolean).sort().at(-1);

  return (
    <>
      <PageHeader
        title={
          <>
            自選股
            <Info label="檢查規則" text={RULES} />
          </>
        }
        lede={lede(stocks, counts)}
        actions={<HoldingAdd />}
      >
        {stocks.length > 0 && (
          <p className="ph-note muted">
            財報依月營收（到 {latestRev ?? "—"}）與季報（到 {latestQ ?? "—"}）和去年同期比較；訊號是最近 10 個交易日。
            這份清單就是通知對象，要通知哪幾種訊號到 <Link href="/settings">設定</Link> 調整。
          </p>
        )}
      </PageHeader>
      {stocks.length > 0 && <WatchList stocks={stocks} counts={counts} signals={listSignals(10)} />}
    </>
  );
}
