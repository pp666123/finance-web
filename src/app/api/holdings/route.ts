import { NextResponse } from "next/server";
import { addHolding, removeHolding } from "@/lib/data/portfolio";
import { notifyInBackground } from "@/lib/notify/send";

export const dynamic = "force-dynamic";

/** POST /api/holdings  body: { code } — 加入持股清單 */
export async function POST(req: Request) {
  const { code } = (await req.json().catch(() => ({}))) as { code?: string };
  try {
    const c = addHolding(String(code ?? ""));
    // 加入時買點、賣點或落底已經亮燈 → 立刻透過 LINE 通知
    notifyInBackground([c.code], process.env.APP_URL ?? new URL(req.url).origin);
    return NextResponse.json({ ok: true, code: c.code, name: c.name });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}

/** DELETE /api/holdings?code=2330 — 從持股清單移除 */
export function DELETE(req: Request) {
  const code = new URL(req.url).searchParams.get("code");
  if (!code) return NextResponse.json({ error: "缺少 code" }, { status: 400 });
  removeHolding(code);
  return NextResponse.json({ ok: true });
}
