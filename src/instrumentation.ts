/** 網站啟動時執行一次：啟動自動更新的排程 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startScheduler } = await import("@/lib/data/scheduler");
    startScheduler();
  }
}
