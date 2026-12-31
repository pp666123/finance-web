import { fmtNum } from "@/lib/format";
import type { PeScenario } from "@/lib/data/peNotes";

export function scenarioValues(s: PeScenario, price: number | null, ttmEps: number | null) {
  const eps = s.eps === "ttm" ? (ttmEps == null ? [] : [ttmEps]) : Array.isArray(s.eps) ? s.eps : [s.eps];
  const epsText = eps.length ? `${eps.map((e) => fmtNum(e)).join("～")} 元` : "—";
  if (!eps.length || price == null) return { eps, epsText, peText: "—" };
  if (eps.some((e) => e <= 0)) return { eps, epsText, peText: "不適用" };
  // EPS 越高本益比越低，區間由低到高顯示
  const pe = eps.map((e) => price / e).sort((a, b) => a - b);
  return { eps, epsText, peText: `${pe.map((v) => fmtNum(v, v >= 100 ? 1 : 2)).join("～")} 倍` };
}
