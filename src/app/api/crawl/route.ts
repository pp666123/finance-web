import { NextResponse } from "next/server";
import { updateLatest, updateQuotes } from "@/lib/data/crawler";
import { crawlDividends } from "@/lib/data/crawler/dividends";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

let running = false;

/** POST /api/crawl  body: { kind: "revenue" | "financials" | "quotes" | "dividends" } — 更新最新一期（股利：今年與去年的除權息＋預告） */
export async function POST(req: Request) {
  const { kind } = (await req.json().catch(() => ({}))) as { kind?: string };
  if (kind !== "revenue" && kind !== "financials" && kind !== "quotes" && kind !== "dividends") {
    return NextResponse.json({ error: "kind 必須是 revenue、financials、quotes 或 dividends" }, { status: 400 });
  }
  if (running) {
    return NextResponse.json({ error: "已有更新在進行中，請等它完成" }, { status: 409 });
  }
  running = true;
  const logs: string[] = [];
  try {
    const log = (m: string) => {
      logs.push(m);
      console.log(m);
    };
    const y = new Date().getFullYear();
    const total =
      kind === "quotes" ? await updateQuotes(log) : kind === "dividends" ? await crawlDividends([y - 1, y], log) : await updateLatest(kind, log);
    return NextResponse.json({ total, logs });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err), logs },
      { status: 500 },
    );
  } finally {
    running = false;
  }
}
