import { NextResponse } from "next/server";
import { friendlyError } from "@/lib/ai/gemini";
import { closeThesis, extractTheses, listTheses, refreshTheses } from "@/lib/ai/theses";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

/** GET /api/theses?code=2330 → 這檔追蹤中的假說 */
export function GET(req: Request) {
  const code = new URL(req.url).searchParams.get("code")?.toUpperCase();
  if (!code) return NextResponse.json({ error: "缺少 code" }, { status: 400 });
  return NextResponse.json({ theses: listTheses(code) });
}

/**
 * POST /api/theses
 *   { action: "extract", code, chatId } → 從這則 AI 回答萃取可追蹤的假說，並先做一次驗證
 *   { action: "refresh", code, force }  → 更新指標並重新驗證
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { action?: string; code?: string; chatId?: number; force?: boolean };
  const code = body.code?.toUpperCase();
  if (!code) return NextResponse.json({ error: "缺少 code" }, { status: 400 });
  try {
    let errors: string[] = [];
    if (body.action === "extract") {
      if (!body.chatId) return NextResponse.json({ error: "缺少 chatId" }, { status: 400 });
      const before = new Set(listTheses(code).map((t) => t.id));
      await extractTheses(code, Number(body.chatId));
      const added = listTheses(code).filter((t) => !before.has(t.id));
      if (added.length) errors = (await refreshTheses(code, false)).errors;
      return NextResponse.json({ theses: listTheses(code), added: added.length, errors });
    }
    errors = (await refreshTheses(code, body.force !== false)).errors;
    return NextResponse.json({ theses: listTheses(code), errors });
  } catch (err) {
    return NextResponse.json({ error: friendlyError(err) }, { status: 500 });
  }
}

/** DELETE /api/theses?id=3 → 停止追蹤（紀錄保留） */
export function DELETE(req: Request) {
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!id) return NextResponse.json({ error: "缺少 id" }, { status: 400 });
  closeThesis(id);
  return NextResponse.json({ ok: true });
}
