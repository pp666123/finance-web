/** 買賣策略分頁共用的格式化與顏色 */
import type { ExitOpts, PlanTrade } from "@/lib/strategy/stockPlan";

export const pct = (v: number | null | undefined, d = 1) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(d)}%`);
export const rate = (v: number | null | undefined) => (v == null ? "—" : `${Math.round(v)}%`);
export const tone = (v: number | null | undefined) => (v == null ? "" : v > 0 ? "up" : v < 0 ? "down" : "");
export const md = (d: string | null) => (d ? d.slice(5).replace("-", "/") : "—");
export const zhang = (v: number) => `${v > 0 ? "+" : ""}${Math.round(v).toLocaleString()} 張`;

export const SELL_COLORS = ["#d9480f", "#0c8599", "#c2255c", "#5c940d", "#495057"];
export const BUY_COLOR = "#c92a2a";
export const EXIT_COLOR: Record<PlanTrade["reason"], string> = { sell: "#d9480f", stop: "#495057", trail: "#495057", tp: "#2b8a3e", time: "#868e96", open: "#868e96" };
export const EXIT_LABEL: Record<PlanTrade["reason"], string> = { sell: "賣點", stop: "停損", trail: "移動停損", tp: "停利", time: "持有到期", open: "持有中" };
/** 買點越低越好（≤ 30 綠、≥ 60 紅）；賣點越高越好（≥ 70 綠、≤ 40 紅） */
export const posTone = (v: number | null | undefined, buy: boolean) =>
  v == null ? "" : buy ? (v <= 30 ? "pos-good" : v >= 60 ? "pos-bad" : "") : v >= 70 ? "pos-good" : v <= 40 ? "pos-bad" : "";
export const exitText = (o: ExitOpts) =>
  [o.stop ? `停損 ${o.stop}%` : "", o.trail ? `移動停損 ${o.trail}%` : "", o.takeProfit ? `停利 ${o.takeProfit}%` : "", o.maxHold ? `最多 ${o.maxHold} 日` : "不限天數"]
    .filter(Boolean)
    .join("、");

export type Opts = ExitOpts & { auto?: boolean };
export const exitsOf = (o: Opts): ExitOpts => ({ stop: o.stop, maxHold: o.maxHold, takeProfit: o.takeProfit, trail: o.trail });
