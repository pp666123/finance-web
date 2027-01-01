import { NextResponse } from "next/server";
import { ensureDetail } from "@/lib/data/crawler/statements";
import { isJobRunning } from "@/lib/data/jobs";
import { getCompany, getLatestQuote } from "@/lib/data/queries";
import { getStatements } from "@/lib/data/statements";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

/** POST /api/statements  body: { code } — 補抓這檔缺的現金流量表與資產負債表明細，回傳換算後的結果 */
export async function POST(req: Request) {
  const { code } = (await req.json().catch(() => ({}))) as { code?: string };
  const company = code ? getCompany(code) : undefined;
  if (!company) return NextResponse.json({ error: "找不到這家公司" }, { status: 404 });
  const view = () => getStatements(company.code, getLatestQuote(company.code)?.close ?? null);
  try {
    if (isJobRunning()) throw new Error("設定頁的資料更新還在進行中，等它完成後再抓這檔的明細，避免被限流");
    await ensureDetail(company.code, req.signal);
    return NextResponse.json({ view: view() });
  } catch (err) {
    return NextResponse.json({ view: view(), error: err instanceof Error ? err.message : String(err) }, { status: 502 });
  }
}
