import { NextResponse } from "next/server";
import { optimizeSell, sellRulePoints, type RankedRule } from "@/lib/signals/sellRules";
import { buyRulePoints, optimizeBuy, type RankedBuy } from "@/lib/signals/buyRules";
import { analyzeBottom } from "@/lib/signals/bottom";
import { buildStockPlan, getPlanOpts, getSellPick } from "@/lib/strategy/stockPlan";
import { stockPrices } from "@/lib/strategy/prices";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/stock-strategy  { code }
 *   → 這檔的買點規則、賣點規則（只用這檔自己的資料挑），
 *     「買點＋賣點＋出場保護」組成的專屬策略回測，以及落底訊號紀錄
 */
export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { code?: string };
  const code = body.code?.trim().toUpperCase();
  if (!code) return NextResponse.json({ error: "缺少股票代號" }, { status: 400 });
  try {
    const px = stockPrices(code);
    if (px.prices.length < 60) return NextResponse.json({ error: `${code} 的股價資料不足（至少要 60 個交易日）` }, { status: 404 });
    const sell = optimizeSell(code);
    const buy = optimizeBuy(code);
    // 上次選的規則不在清單裡（例如參數已經不是前幾名）：單獨算出來補上
    const sellPick = getSellPick(code);
    const sellListed = new Set(sell ? [sell.best, ...sell.others, ...(sell.thin ?? [])].map((r) => r?.rule.id) : []);
    const sellExtra = sell
      ? (sellPick ?? []).filter((id) => !sellListed.has(id)).map((id) => sellRulePoints(code, id)).filter((x): x is RankedRule => !!x)
      : [];
    const saved = getPlanOpts(code);
    const buyList = buy ? [buy.best, ...buy.others, ...buy.thin].filter((x): x is RankedBuy => !!x) : [];
    const buyExtra =
      saved?.buyId && !buyList.some((r) => r.rule.id === saved.buyId) ? [buyRulePoints(code, saved.buyId)].filter((x): x is RankedBuy => !!x) : [];
    const sellList = sell ? [sell.best, ...sell.others, ...(sell.thin ?? []), ...sellExtra].filter((x): x is RankedRule => !!x) : [];
    const { plan, buyId, opts } = buildStockPlan(code, [...buyList, ...buyExtra], sellList, sellPick, saved);
    return NextResponse.json({
      code,
      name: px.name,
      prices: px.prices,
      sell: sell ? { ...sell, extra: sellExtra } : null,
      sellPick,
      buy: buy ? { ...buy, extra: buyExtra } : null,
      buyPick: buyId,
      plan,
      planOpts: opts,
      bottom: analyzeBottom(code),
    });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
