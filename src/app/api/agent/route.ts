import { NextResponse } from "next/server";
import { friendlyError } from "@/lib/ai/gemini";
import { askAgent, type ChatTurn, type WebMode } from "@/lib/ai/agent";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** POST /api/agent  body: { question, history: [{role, text}], sessionId } */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    question?: string;
    history?: ChatTurn[];
    sessionId?: string;
    code?: string;
    web?: string;
  };
  const question = String(body.question ?? "").trim();
  if (!question) return NextResponse.json({ error: "請輸入問題" }, { status: 400 });
  const history = (Array.isArray(body.history) ? body.history : [])
    .filter((t) => (t.role === "user" || t.role === "model") && typeof t.text === "string")
    .slice(-10);
  try {
    const code = body.code ? String(body.code).trim().toUpperCase() : undefined;
    const web: WebMode = body.web === "always" || body.web === "off" ? body.web : "auto";
    const result = await askAgent(question, history, String(body.sessionId ?? "default"), code, web);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ error: friendlyError(err) }, { status: 500 });
  }
}
