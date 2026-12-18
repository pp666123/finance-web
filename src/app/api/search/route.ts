import { NextResponse } from "next/server";
import { searchCompanies } from "@/lib/data/queries";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("q") ?? "";
  return NextResponse.json(searchCompanies(q));
}
