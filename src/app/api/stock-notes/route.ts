import { NextResponse } from "next/server";
import { friendlyError } from "@/lib/ai/gemini";
import { clearStockNote, consolidate, getStockNote, listStockQa } from "@/lib/ai/stockNotes";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** GET /api/stock-notes?code=2330 → 重點整理 + 過去問答 */
export function GET(req: Request) {
  const code = new URL(req.url).searchParams.get("code")?.toUpperCase();
  if (!code) return NextResponse.json({ error: "缺少 code" }, { status: 400 });
  return NextResponse.json({ note: getStockNote(code), qa: listStockQa(code) });
}

/** POST /api/stock-notes  body: { code, chatId } → 把這則問答併入重點整理 */
export async function POST(req: Request) {
  const { code, chatId } = (await req.json().catch(() => ({}))) as { code?: string; chatId?: number };
  if (!code || !chatId) return NextResponse.json({ error: "缺少 code 或 chatId" }, { status: 400 });
  try {
    const note = await consolidate(code.toUpperCase(), Number(chatId));
    return NextResponse.json({ note, qa: listStockQa(code.toUpperCase()) });
  } catch (err) {
    return NextResponse.json({ error: friendlyError(err) }, { status: 500 });
  }
}

/** DELETE /api/stock-notes?code=2330 → 清除重點整理（原始問答與版本紀錄保留） */
export function DELETE(req: Request) {
  const code = new URL(req.url).searchParams.get("code")?.toUpperCase();
  if (!code) return NextResponse.json({ error: "缺少 code" }, { status: 400 });
  clearStockNote(code);
  return NextResponse.json({ note: null });
}
