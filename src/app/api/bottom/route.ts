import { NextResponse } from "next/server";
import { marketBottomList, marketBottomStats } from "@/lib/signals/bottom";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * GET  /api/bottom   → 今天的全市場落底清單（有快取才回傳，list = null 代表還沒掃）
 * POST /api/bottom   → 重新掃描全市場（約數秒），順便更新全市場回測
 */
export function GET() {
  return NextResponse.json({ list: marketBottomList(false) });
}

export function POST() {
  try {
    const list = marketBottomList(true);
    const stats = marketBottomStats();
    return NextResponse.json({ list, stats });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
