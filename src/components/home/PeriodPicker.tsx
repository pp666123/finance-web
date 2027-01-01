"use client";

/** 首頁排行的期間切換（月份或季度）：上一期／下一期／選單 */
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import Link from "@/components/ui/Link";
import { useReportNav } from "@/lib/ui/navProgress";

const nice = (p: string) => (p.includes("Q") ? p : `${p.slice(0, 4)} 年 ${Number(p.slice(5))} 月`);

export default function PeriodPicker({ param, tab, periods, current, note }: { param: "month" | "quarter"; tab?: string; periods: string[]; current: string; note?: string }) {
  const router = useRouter();
  const [navigating, start] = useTransition();
  useReportNav(navigating);
  const href = (p: string) => `/?${tab ? `tab=${tab}&` : ""}${param}=${p}`;
  const i = periods.indexOf(current); // 新到舊
  const unit = param === "month" ? "個月" : "季";
  const step = (p: string | undefined, label: string, icon: string) =>
    p ? (
      <Link href={href(p)} className="rm-step" aria-label={`${label}（${nice(p)}）`} title={nice(p)} scroll={false}>
        {icon}
      </Link>
    ) : (
      <span className="rm-step off" aria-hidden>
        {icon}
      </span>
    );
  return (
    <div className="rm-bar">
      <div className="rm-pick">
        {step(periods[i + 1], `上一${unit}`, "‹")}
        <select
          aria-label={param === "month" ? "選擇月份" : "選擇季度"}
          value={current}
          onChange={(e) => {
            const p = e.target.value;
            start(() => router.push(href(p), { scroll: false }));
          }}
        >
          {periods.map((p, k) => (
            <option key={p} value={p}>
              {nice(p)}
              {k === 0 ? "（最新）" : ""}
            </option>
          ))}
        </select>
        {step(periods[i - 1], `下一${unit}`, "›")}
        {i > 0 && (
          <Link href={href(periods[0])} scroll={false}>
            回到最新
          </Link>
        )}
      </div>
      {note && <span>{note}</span>}
      <Link href="/settings#db-h" className="rm-set">
        更新資料與預設期間
      </Link>
    </div>
  );
}
