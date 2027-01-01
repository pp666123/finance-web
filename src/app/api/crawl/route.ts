import { NextResponse } from "next/server";
import { backfillSteps, type CrawlKind, KIND_LABEL, KINDS, latestSteps } from "@/lib/data/crawlPlans";
import { cancelJob, getJob, getJobHistory, startJob } from "@/lib/data/jobs";

export const dynamic = "force-dynamic";

const state = () => ({ job: getJob(), history: getJobHistory() });

/** GET /api/crawl → 目前的更新進度與最近紀錄 */
export function GET() {
  return NextResponse.json(state());
}

/**
 * POST /api/crawl → 在背景開始更新，馬上回傳進度
 *   { kind }                        更新最新一期（quotes / revenue / financials / dividends）
 *   { kind, from, to, force? }      補抓一段期間
 */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { kind?: string; from?: string; to?: string; force?: boolean };
  if (!KINDS.includes(b.kind as CrawlKind)) return NextResponse.json({ error: `kind 必須是 ${KINDS.join("、")}` }, { status: 400 });
  const kind = b.kind as CrawlKind;
  try {
    if (b.from || b.to) {
      const from = String(b.from ?? "");
      const to = String(b.to ?? "");
      startJob(`補抓${KIND_LABEL[kind]} ${from} ～ ${to}`, backfillSteps(kind, from, to, !!b.force));
    } else {
      startJob(`更新最新${KIND_LABEL[kind]}`, latestSteps([kind]));
    }
    return NextResponse.json(state());
  } catch (err) {
    return NextResponse.json({ ...state(), error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}

/** DELETE /api/crawl → 取消；正在抓的那一步做完才停 */
export function DELETE() {
  cancelJob();
  return NextResponse.json(state());
}
