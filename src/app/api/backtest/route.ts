import { NextResponse } from "next/server";
import { currentPicks, runBacktest, type Strategy } from "@/lib/strategy/factorBacktest";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** POST /api/backtest  body: { strategy } → 回測結果 + 目前符合條件的股票 */
export async function POST(req: Request) {
  const { strategy } = (await req.json().catch(() => ({}))) as { strategy?: Strategy };
  if (!strategy) return NextResponse.json({ error: "缺少 strategy" }, { status: 400 });
  try {
    const result = runBacktest(strategy);
    const now = currentPicks(strategy);
    return NextResponse.json({ result, current: now });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
