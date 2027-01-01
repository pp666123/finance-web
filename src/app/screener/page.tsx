import PageHeader from "@/components/ui/PageHeader";
import FactorLab from "@/components/screener/FactorLab";
import BottomMarketPanel from "@/components/screener/BottomMarketPanel";
import { ScoreRankTable } from "@/components/screener/RankTables";
import { FIELDS, listStrategies } from "@/lib/strategy/factorBacktest";
import { getFactorRanking } from "@/lib/strategy/factors";
import { cachedMarketBottomStats, marketBottomList } from "@/lib/signals/bottom";

export const dynamic = "force-dynamic";
export const metadata = { title: "選股｜台股財報速查" };

const TABS = [
  { key: "factor", label: "因子選股", href: "/screener", lede: "設定條件（成長、估值、籌碼…），看過去照這個方法換股的表現，以及今天有哪些股票符合。" },
  { key: "score", label: "綜合評分", href: "/screener?tab=score", lede: "每家公司在同產業裡的價值、成長、品質、動能、籌碼五類分數（0–100），越高越好。" },
  { key: "bottom", label: "落底清單", href: "/screener?tab=bottom", lede: "全市場最近 3 個交易日出現落底訊號的股票：跌得比自己平常深、V 形反彈、還沒回到月線。" },
] as const;

/** 選股：只做「從全市場找股票」。單一股票什麼時候買賣，在個股頁的「買賣策略」 */
export default async function ScreenerPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: t } = await searchParams;
  const tab = TABS.find((x) => x.key === t) ?? TABS[0];
  return (
    <>
      <PageHeader title="選股" lede={tab.lede} tabs={[...TABS]} current={tab.key} />
      {tab.key === "factor" ? (
        <FactorLab fields={FIELDS} initialSaved={listStrategies()} />
      ) : tab.key === "score" ? (
        <section className="panel section">
          <ScoreRankTable
            rows={getFactorRanking().map((r) => ({
              code: r.code,
              name: r.name,
              industry: r.industry,
              peer_count: r.peer_count,
              score_total: r.score_total,
              score_value: r.score_value,
              score_growth: r.score_growth,
              score_quality: r.score_quality,
              score_momentum: r.score_momentum,
              score_chips: r.score_chips,
              rank_in_industry: r.rank_in_industry,
              rank_in_market: r.rank_in_market,
              profit_falling: r.profit_falling,
              falling_note: r.falling_note,
            }))}
          />
        </section>
      ) : (
        <BottomMarketPanel initial={marketBottomList(false)} stats={cachedMarketBottomStats()} />
      )}
    </>
  );
}
