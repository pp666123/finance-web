import { type CrawlKind, KINDS } from "@/lib/data/crawlPlans";
import { getAuto, getRankDefault, nextDue } from "@/lib/data/dataSettings";

const fmt = (d: Date | null) =>
  d ? `${d.getMonth() + 1}/${d.getDate()}（${"日一二三四五六"[d.getDay()]}）${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : null;

/** 給設定頁的資料 */
export function dataSettingsView() {
  const auto = getAuto();
  return {
    auto,
    next: Object.fromEntries(KINDS.map((k) => [k, fmt(nextDue(auto[k]))])) as Record<CrawlKind, string | null>,
    rank: getRankDefault(),
  };
}
export type DataSettingsView = ReturnType<typeof dataSettingsView>;
