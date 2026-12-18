import { redirect } from "next/navigation";

/** 舊網址：因子選股搬到 /screener；個股的籌碼背離策略搬到個股頁的「買賣策略」 */
export default async function OldStrategies({ searchParams }: { searchParams: Promise<{ tab?: string; code?: string; s?: string }> }) {
  const { tab, code, s } = await searchParams;
  if (code) redirect(`/stock/${encodeURIComponent(code.toUpperCase())}?tab=strategy`);
  if (tab === "chip") redirect("/watchlist");
  redirect(s ? `/screener?s=${encodeURIComponent(s)}` : "/screener");
}
