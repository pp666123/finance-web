import { NextResponse } from "next/server";
import { getForecastHistory, queryForecast } from "@/lib/ai/forecast";
import { friendlyError } from "@/lib/ai/gemini";
import { getCompany } from "@/lib/data/queries";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** POST /api/forecast  body: { code } — 用 Gemini 查詢法人預估 EPS 並存入資料庫 */
export async function POST(req: Request) {
  const { code } = (await req.json().catch(() => ({}))) as { code?: string };
  const company = code ? getCompany(code) : undefined;
  if (!company) return NextResponse.json({ error: "找不到這家公司" }, { status: 404 });
  try {
    const forecasts = await queryForecast(company.code, company.name);
    return NextResponse.json({ forecasts, history: getForecastHistory(company.code) });
  } catch (err) {
    return NextResponse.json({ error: friendlyError(err) }, { status: 500 });
  }
}
