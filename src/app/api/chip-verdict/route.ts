import { NextResponse } from "next/server";
import { judgeChips } from "@/lib/ai/chipJudge";
import { friendlyError } from "@/lib/ai/gemini";
import { listChipVersions, restoreChipVersion } from "@/lib/data/chipVerdict";
import type { Market } from "@/lib/data/crawler/store";
import { getCompany } from "@/lib/data/queries";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * POST /api/chip-verdict  body: { code } — 抓官方籌碼資料，由 Gemini 判定燈號，存成新版本
 *                         body: { code, restore: 版本 id } — 把舊版本還原成最新版
 */
export async function POST(req: Request) {
  const { code, restore } = (await req.json().catch(() => ({}))) as { code?: string; restore?: number };
  const company = code ? getCompany(code) : undefined;
  if (!company) return NextResponse.json({ error: "找不到這家公司" }, { status: 404 });
  try {
    if (restore != null) {
      restoreChipVersion(company.code, Number(restore));
      return NextResponse.json({ versions: listChipVersions(company.code) });
    }
    if (company.market !== "sii" && company.market !== "otc") return NextResponse.json({ error: "只支援上市與上櫃股票" }, { status: 400 });
    return NextResponse.json({ versions: await judgeChips(company.code, company.name, company.market as Market) });
  } catch (err) {
    return NextResponse.json({ error: friendlyError(err) }, { status: 500 });
  }
}
