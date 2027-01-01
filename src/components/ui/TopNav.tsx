"use client";

import Link from "@/components/ui/Link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", label: "總覽" },
  { href: "/watchlist", label: "自選股" },
  { href: "/screener", label: "選股" },
  { href: "/settings", label: "設定" },
] as const;

/** 主要導覽：目前所在的頁面加底線；自選股旁邊顯示有財報警示的檔數 */
export default function TopNav({ alertCount }: { alertCount: number }) {
  const path = usePathname();
  const on = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  return (
    <nav className="topnav" aria-label="主要頁面">
      {ITEMS.map((it) => (
        <Link key={it.href} href={it.href} aria-current={on(it.href) ? "page" : undefined}>
          {it.label}
          {it.href === "/watchlist" && alertCount > 0 && (
            <span className="nav-badge" aria-label={`${alertCount} 檔有財報警示`}>
              {alertCount}
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}
