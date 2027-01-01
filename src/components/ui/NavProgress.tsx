"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { markPop, setNav, useNavPending } from "@/lib/ui/navProgress";

const POP = "history";

/**
 * 頁面最上方的換頁進度條：真的在換頁才出現，換完就消失。
 * 瀏覽器不會告訴我們換頁完成了百分之幾，所以用來回移動表示「進行中」，不顯示假的進度。
 */
export default function NavProgress() {
  const pathname = usePathname();
  const search = useSearchParams();
  const pending = useNavPending();

  // 上一頁／下一頁不經過連結：網址已經變了、畫面還沒跟上，就是還在換頁
  const url = `${pathname}?${search?.toString() ?? ""}`;
  const rendered = useRef(url); // 畫面上目前是哪一頁
  useEffect(() => {
    rendered.current = url;
    setNav(POP, false);
  }, [url]);
  useEffect(() => {
    const onPop = () => {
      markPop();
      const target = `${location.pathname}?${new URLSearchParams(location.search).toString()}`;
      // 有快取時，輪到這裡畫面通常已經換好，就不會出現進度條
      setNav(POP, target !== rendered.current);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // 換頁中把目前頁面調淡（CSS 有 0.25 秒延遲，很快的換頁不會閃）
  useEffect(() => {
    document.documentElement.toggleAttribute("data-nav-loading", pending);
  }, [pending]);

  if (!pending) return null;
  return (
    <div className="nav-progress" role="progressbar" aria-label="頁面載入中" aria-busy>
      <span />
    </div>
  );
}
