"use client";

import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";
import { doneNav, startNav } from "@/lib/ui/navProgress";

/** router.refresh()，重新載入期間顯示上方進度條；pending 可用來讓按鈕維持「處理中」 */
export function useRefresh(): [() => void, boolean] {
  const router = useRouter();
  const [pending, start] = useTransition();
  useEffect(() => {
    if (pending) startNav();
    else doneNav();
  }, [pending]);
  return [() => start(() => router.refresh()), pending];
}
