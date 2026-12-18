import { NextResponse } from "next/server";
import { getDividends } from "@/lib/data/dividends";
import { ensureDividendDetails } from "@/lib/data/crawler/dividends";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** GET /api/dividends?code=2330 → 補查上市的權／權息詳細資料（需要的話），回傳這檔的股利資訊 */
export async function GET(req: Request) {
  const code = new URL(req.url).searchParams.get("code")?.trim().toUpperCase();
  if (!code) return NextResponse.json({ error: "缺少 code" }, { status: 400 });
  let error: string | null = null;
  try {
    if (getDividends(code).needDetail) await ensureDividendDetails(code);
  } catch (err) {
    error = `補查配股明細失敗：${err instanceof Error ? err.message : String(err)}`;
  }
  return NextResponse.json({ ...getDividends(code), error });
}
