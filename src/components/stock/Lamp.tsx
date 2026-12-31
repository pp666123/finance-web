import type { Light } from "@/lib/data/chipVerdict";

export const LIGHT_ORDER: Light[] = ["red", "yellow", "green"];
export const NAME = { red: "紅燈", yellow: "黃燈", green: "綠燈" } as const;

/** 三顆燈都畫出來，只有判定的那顆亮；旁邊一律附文字，不只靠顏色分辨 */
export function Lamp({ light, large }: { light: Light; large?: boolean }) {
  return (
    <span className={`cvd-lamp${large ? " large" : ""}`} role="img" aria-label={NAME[light]}>
      {LIGHT_ORDER.map((l) => (
        <i key={l} className={`${l}${l === light ? " on" : ""}`} />
      ))}
    </span>
  );
}
