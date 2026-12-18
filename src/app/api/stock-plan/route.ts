import { NextResponse } from "next/server";
import { optimizeBuy, buyRulePoints, type RankedBuy } from "@/lib/signals/buyRules";
import { optimizeSell, sellRulePoints, type RankedRule } from "@/lib/signals/sellRules";
import { isHolding } from "@/lib/data/portfolio";
import { notifyInBackground } from "@/lib/notify/send";
import { buildStockPlan, normalizeExits, setPlanOpts, setSellPick } from "@/lib/strategy/stockPlan";

export const dynamic = "force-dynamic";

/**
 * POST /api/stock-plan  { code, buyId, sellIds, stop, maxHold, takeProfit, trail }
 *   → 存下這檔的策略（買點規則、賣點規則、出場保護），重新回測。
 *     這檔在自選股裡的話，之後的買點／賣點通知就用新規則。
 */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as {
    code?: string;
    buyId?: string | null;
    sellIds?: string[];
    stop?: number;
    maxHold?: number;
    takeProfit?: number;
    trail?: number;
  };
  const code = b.code?.trim().toUpperCase();
  if (!code || !Array.isArray(b.sellIds)) return NextResponse.json({ error: "缺少 code 或 sellIds" }, { status: 400 });
  const exits = normalizeExits({ stop: Number(b.stop) || 0, maxHold: Number(b.maxHold) || 0, takeProfit: Number(b.takeProfit) || 0, trail: Number(b.trail) || 0 });
  const buyId = typeof b.buyId === "string" && b.buyId ? b.buyId : null;
  try {
    const buyOpt = optimizeBuy(code);
    const sellOpt = optimizeSell(code);
    const find = <T extends { rule: { id: string } }>(list: (T | null | undefined)[], id: string, one: (c: string, i: string) => T | null) =>
      list.find((x) => x?.rule.id === id) ?? one(code, id);
    const buyList = buyOpt ? [buyOpt.best, ...buyOpt.others, ...buyOpt.thin] : [];
    const sellList = sellOpt ? [sellOpt.best, ...sellOpt.others, ...(sellOpt.thin ?? [])] : [];
    const buy = buyId ? (find(buyList, buyId, buyRulePoints) as RankedBuy | null) : null;
    const sells = b.sellIds.map((id) => find(sellList, id, sellRulePoints)).filter((x): x is RankedRule => !!x);

    setPlanOpts(code, { buyId, ...exits });
    setSellPick(code, sells.map((x) => x.rule.id));
    const notifies = isHolding(code);
    if (notifies) notifyInBackground([code], process.env.APP_URL ?? new URL(req.url).origin);

    const { plan, opts } = buildStockPlan(code, buy ? [buy] : [], sells, sells.map((x) => x.rule.id), { buyId, ...exits });
    return NextResponse.json({ plan, planOpts: opts, notifies });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
