import { NextResponse } from "next/server";
import { getPlanOpts, getSellPick, normalizeExits, optimizePlan } from "@/lib/strategy/stockPlan";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/plan-search  { code }
 *   → 把這檔的買點規則 × 賣點組合 × 出場參數（停損、移動停損、停利、持有天數）一起搜尋，
 *     回傳建議組合、其他類型的好組合、目前組合的成績，以及可信度檢查。只計算，不會改設定；
 *     使用者按「套用」才由 /api/stock-plan 存起來。
 */
export async function POST(req: Request) {
  const { code: raw } = (await req.json().catch(() => ({}))) as { code?: string };
  const code = raw?.trim().toUpperCase();
  if (!code) return NextResponse.json({ error: "缺少 code" }, { status: 400 });
  try {
    const saved = getPlanOpts(code);
    const sellIds = getSellPick(code) ?? [];
    const r = optimizePlan(code, saved?.buyId ? { buyId: saved.buyId, sellIds, opts: normalizeExits(saved) } : null);
    if (!r) return NextResponse.json({ error: "資料不足，無法搜尋" }, { status: 404 });
    return NextResponse.json(r);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
