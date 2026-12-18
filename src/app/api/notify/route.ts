import { NextResponse } from "next/server";
import { notifyPending } from "@/lib/notify/send";
import { sendLine } from "@/lib/notify/line";
import { getBottomScope, getNotifyTypes, lineConfigured, setBottomScope, setNotifyType, type NotifyKind } from "@/lib/notify/settings";
import { scanSignals } from "@/lib/notify/signals";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const state = () => ({ configured: lineConfigured(), types: getNotifyTypes(), scope: getBottomScope() });

/** GET /api/notify → LINE 是否已設定、各種通知開關、落底範圍 */
export function GET() {
  return NextResponse.json(state());
}

/**
 * POST /api/notify
 *   { action: "type", kind, on }   → 開關一種通知（buy / sell / bottom / finance）
 *   { action: "scope", scope }     → 落底範圍（holdings / all）
 *   { action: "scan" }             → 立即掃描自選股並推播還沒通知的
 *   { action: "test" }             → 送一則測試訊息到 LINE
 */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { action?: string; kind?: string; on?: boolean; scope?: string };
  const origin = process.env.APP_URL ?? new URL(req.url).origin;
  try {
    if (b.action === "type") {
      if (!["buy", "sell", "bottom", "finance"].includes(b.kind ?? "")) return NextResponse.json({ error: "未知的通知種類" }, { status: 400 });
      setNotifyType(b.kind as NotifyKind, !!b.on);
      return NextResponse.json(state());
    }
    if (b.action === "scope") {
      setBottomScope(b.scope === "all" ? "all" : "holdings");
      return NextResponse.json(state());
    }
    if (b.action === "test") {
      await sendLine("✅ 台股財報速查：LINE 通知設定成功。\n自選股出現買點、賣點、落底或新的財報警示時，會在收盤後通知你。");
      return NextResponse.json({ ...state(), message: "已送出測試訊息，請看 LINE" });
    }
    if (b.action === "scan") {
      const s = scanSignals();
      const n = await notifyPending(origin);
      const message = n.error
        ? `掃描 ${s.scanned} 檔自選股，新增 ${s.added} 個訊號。${n.error}`
        : `掃描 ${s.scanned} 檔自選股（資料到 ${s.date ?? "—"}），新增 ${s.added} 個訊號${n.sent ? `，已推播 ${n.sent} 則到 LINE` : "，沒有需要推播的新訊號"}`;
      return NextResponse.json({ ...state(), message, error: n.error });
    }
    return NextResponse.json({ error: "未知的 action" }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ ...state(), error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
