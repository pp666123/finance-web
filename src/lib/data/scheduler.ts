/**
 * 自動更新：網站開著時每 30 秒檢查一次，到設定的時間就開始抓。
 * 網站沒開而錯過的，下次啟動會補跑一次。
 */
import { KIND_LABEL, latestSteps } from "@/lib/data/crawlPlans";
import { claimDue } from "@/lib/data/dataSettings";
import { isJobRunning, startJob } from "@/lib/data/jobs";

const g = globalThis as { __crawlTimer?: ReturnType<typeof setInterval> };

function tick() {
  try {
    if (isJobRunning()) return; // 等手動的做完，下一輪再檢查
    const due = claimDue();
    if (due.length) startJob(`自動更新：${due.map((k) => KIND_LABEL[k]).join("、")}`, latestSteps(due), "auto");
  } catch (err) {
    console.error("自動更新檢查失敗", err);
  }
}

export const schedulerRunning = () => !!g.__crawlTimer;

export function startScheduler() {
  if (g.__crawlTimer) return;
  g.__crawlTimer = setInterval(tick, 30_000);
  setTimeout(tick, 3_000);
}
