"use client";

/**
 * 換頁狀態（瀏覽器端）：記錄現在有哪些換頁還沒完成，全部完成才算結束。
 * 只接 Next／React 回報的真實狀態，不猜、不用計時器：
 *   連結            components/ui/Link 的 useLinkStatus
 *   搜尋、重新整理   useTransition 的 pending
 *   上一頁／下一頁   NavProgress 比對網址和畫面
 */
import { useEffect, useId, useSyncExternalStore } from "react";

const active = new Set<string>();
const listeners = new Set<() => void>();

export function setNav(key: string, pending: boolean) {
  if (active.has(key) === pending) return;
  if (pending) active.add(key);
  else active.delete(key);
  listeners.forEach((l) => l());
}

let poppedAt = 0;
/** 瀏覽器的上一頁／下一頁觸發時呼叫 */
export function markPop() {
  poppedAt = Date.now();
}
/** 現在這一頁是不是剛從上一頁／下一頁回來的 */
export const isBackNavigation = () => Date.now() - poppedAt < 2000;

/** 回報這個元件觸發的換頁是否還在進行；元件被換掉時自動結束 */
export function useReportNav(pending: boolean) {
  const key = useId();
  useEffect(() => {
    if (!pending) return;
    setNav(key, true);
    return () => setNav(key, false);
  }, [key, pending]);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export const useNavPending = () =>
  useSyncExternalStore(
    subscribe,
    () => active.size > 0,
    () => false,
  );
