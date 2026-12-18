"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { doneNav, startNav, subscribeNav } from "@/lib/ui/navProgress";

/** 頁面最上方的換頁進度條：點連結、搜尋跳頁時出現，新頁面出來就消失 */
export default function NavProgress() {
  const pathname = usePathname();
  const search = useSearchParams();
  const [state, setState] = useState<"idle" | "loading" | "done">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () =>
      subscribeNav((on) => {
        if (timer.current) clearTimeout(timer.current);
        if (on) {
          setState("loading");
          // 保險：太久沒換頁（例如連到同一頁）就自己收掉
          timer.current = setTimeout(doneNav, 20000);
        } else {
          setState("done");
          timer.current = setTimeout(() => setState("idle"), 350);
        }
      }),
    [],
  );

  // 網址變了 = 新頁面已經出來
  const url = `${pathname}?${search?.toString() ?? ""}`;
  useEffect(() => {
    doneNav();
  }, [url]);

  // 點站內連結就開始
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a");
      if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      const href = a.getAttribute("href");
      if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) return;
      const to = new URL(a.href, location.href);
      if (to.origin !== location.origin) return;
      if (to.pathname === location.pathname && to.search === location.search) return; // 同一頁（含 #錨點）
      startNav();
    };
    const onPop = () => startNav();
    // capture：在 next/link 呼叫 preventDefault 之前先看到點擊
    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPop);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPop);
    };
  }, []);

  // 換頁中把目前頁面調淡（CSS 有 0.25 秒延遲，很快的換頁不會閃）
  useEffect(() => {
    const el = document.documentElement;
    if (state === "loading") el.setAttribute("data-nav-loading", "");
    else el.removeAttribute("data-nav-loading");
  }, [state]);

  if (state === "idle") return null;
  return (
    <div className={`nav-progress ${state}`} role="progressbar" aria-label="頁面載入中" aria-busy={state === "loading"}>
      <span />
    </div>
  );
}
