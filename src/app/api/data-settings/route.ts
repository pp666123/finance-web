import { NextResponse } from "next/server";
import type { CrawlKind } from "@/lib/data/crawlPlans";
import { type AutoItem, type RankDefault, setAutoItem, setRankDefault } from "@/lib/data/dataSettings";
import { dataSettingsView } from "@/lib/data/dataSettingsView";
import { startScheduler } from "@/lib/data/scheduler";

export const dynamic = "force-dynamic";

/**
 * POST /api/data-settings
 *   { auto: { kind, item: { on, days, time } } }   自動更新時間
 *   { rank: { month?, quarter? } }                 首頁排行的預設期間（latest 或指定期間）
 */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { auto?: { kind: CrawlKind; item: AutoItem }; rank?: Partial<RankDefault> };
  try {
    if (b.auto) {
      setAutoItem(b.auto.kind, b.auto.item);
      startScheduler(); // 已經啟動就不會重複
    }
    if (b.rank) setRankDefault(b.rank);
    return NextResponse.json(dataSettingsView());
  } catch (err) {
    return NextResponse.json({ ...dataSettingsView(), error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
