import { NextResponse } from "next/server";
import { friendlyError } from "@/lib/ai/gemini";
import { updatePeNote } from "@/lib/ai/peUpdate";
import { listPeVersions, restorePeVersion } from "@/lib/data/peNotes";
import { getCompany } from "@/lib/data/queries";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

/**
 * POST /api/pe-notes  body: { code } — 用 Gemini 更新本益比筆記，存成新版本
 *                     body: { code, restore: 版本 id } — 把舊版本還原成最新版
 */
export async function POST(req: Request) {
  const { code, restore } = (await req.json().catch(() => ({}))) as { code?: string; restore?: number };
  const company = code ? getCompany(code) : undefined;
  if (!company) return NextResponse.json({ error: "找不到這家公司" }, { status: 404 });
  try {
    if (restore != null) {
      restorePeVersion(company.code, Number(restore));
      return NextResponse.json({ versions: listPeVersions(company.code) });
    }
    return NextResponse.json({ versions: await updatePeNote(company.code, company.name) });
  } catch (err) {
    return NextResponse.json({ error: friendlyError(err) }, { status: 500 });
  }
}
