import { NextResponse } from "next/server";
import { deleteStrategy, listStrategies, saveStrategy, type Strategy } from "@/lib/strategy/factorBacktest";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(listStrategies());
}

/** POST /api/strategies  body: { name, strategy, note?, id? } — 新增或更新 */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { name?: string; strategy?: Strategy; note?: string; id?: number };
  const name = String(b.name ?? "").trim();
  if (!name) return NextResponse.json({ error: "請輸入策略名稱" }, { status: 400 });
  if (!b.strategy) return NextResponse.json({ error: "缺少 strategy" }, { status: 400 });
  try {
    const id = saveStrategy(name, b.strategy, b.note, b.id);
    return NextResponse.json({ id, list: listStrategies() });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}

/** DELETE /api/strategies?id=1 */
export function DELETE(req: Request) {
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!id) return NextResponse.json({ error: "缺少 id" }, { status: 400 });
  deleteStrategy(id);
  return NextResponse.json({ list: listStrategies() });
}
