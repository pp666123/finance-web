"use client";

import { useState } from "react";
import { useRefresh } from "@/components/ui/useRefresh";

export default function CrawlPanel() {
  const [refresh] = useRefresh();
  type Kind = "revenue" | "financials" | "quotes" | "dividends";
  const [busy, setBusy] = useState<null | Kind>(null);
  const [log, setLog] = useState<string>("");

  const run = async (kind: Kind) => {
    setBusy(kind);
    setLog(
      kind === "revenue"
        ? "正在更新最新月營收…"
        : kind === "financials"
          ? "正在更新最新一季財報…"
          : kind === "dividends"
            ? "正在更新今年與去年的除權息、除權息預告（約 10 秒）…"
            : "正在更新收盤價，並補抓上次之後缺的日子（每缺一天約 12 秒）…",
    );
    try {
      const res = await fetch("/api/crawl", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind }),
      });
      const data = (await res.json()) as { total?: number; logs?: string[]; error?: string };
      const lines = data.logs ?? [];
      if (data.error) lines.push(`錯誤：${data.error}`);
      else lines.push(`完成，寫入 ${data.total ?? 0} 筆`);
      setLog(lines.join("\n"));
      refresh();
    } catch (err) {
      setLog(`無法連線到伺服器：${err instanceof Error ? err.message : err}`);
    } finally {
      setBusy(null);
    }
  };

  const Spin = () => <span className="spinner" aria-hidden />;

  return (
    <>
      <div className="btn-row">
        <button className="btn" disabled={!!busy} onClick={() => run("revenue")}>
          {busy === "revenue" ? <><Spin />更新中</> : "更新最新月營收"}
        </button>
        <button className="btn" disabled={!!busy} onClick={() => run("financials")}>
          {busy === "financials" ? <><Spin />更新中</> : "更新最新一季財報"}
        </button>
        <button className="btn" disabled={!!busy} onClick={() => run("quotes")}>
          {busy === "quotes" ? <><Spin />更新中</> : "更新收盤價"}
        </button>
        <button className="btn" disabled={!!busy} onClick={() => run("dividends")}>
          {busy === "dividends" ? <><Spin />更新中</> : "更新除權息"}
        </button>
      </div>
      {log && (
        <pre className="log" aria-live="polite">
          {log}
        </pre>
      )}
      <p className="hint">
        要抓歷史資料，在終端機執行 <code>npm run crawl</code>（近 36 個月營收與 12 季財報，約需 10–15 分鐘）；歷年除權息執行 <code>npm run crawl -- dividends</code>（近 3 年，約 20 秒）。
      </p>
    </>
  );
}
