import { NextResponse } from "next/server";
import { crawlNews, getNews } from "@/lib/data/news";
import { getCompany } from "@/lib/data/queries";

export const dynamic = "force-dynamic";

/** POST /api/news  body: { code } — 抓最新新聞並回傳 */
export async function POST(req: Request) {
  const { code } = (await req.json().catch(() => ({}))) as { code?: string };
  const company = code ? getCompany(code) : undefined;
  if (!company) return NextResponse.json({ error: "找不到這家公司" }, { status: 404 });
  try {
    await crawlNews(company.code, company.name);
    return NextResponse.json({ news: getNews(company.code) });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
