"use client";

/**
 * AI 助理：每一頁右下角的按鈕，點開是側邊的對話框。
 * 在個股頁時自動帶入那檔股票（AI 預設針對這檔回答），回答後在背景把問答併入這檔的「AI 重點」與「可追蹤的假說」，
 * 並通知個股頁的「新聞與筆記」分頁更新（window 事件 stock-notes-updated）。
 */
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import AgentChat from "./AgentChat";

export const OPEN_EVENT = "ai-dock-open";

/** 其他元件呼叫：打開 AI 助理（可以帶一個問題） */
export function openAiDock(question?: string) {
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { question } }));
}

export default function AiDock({ names }: { names?: Record<string, string> }) {
  const path = usePathname();
  const code = path.match(/^\/stock\/([^/?#]+)/)?.[1]?.toUpperCase();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const [seed, setSeed] = useState<string | undefined>();

  useEffect(() => {
    const onOpen = (e: Event) => {
      setSeed((e as CustomEvent<{ question?: string }>).detail?.question);
      setOpen(true);
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);
  useEffect(() => {
    // 個股頁的名稱從頁面標題拿（不用另外查詢）
    setName(code ? (names?.[code] ?? document.querySelector("[data-stock-name]")?.getAttribute("data-stock-name") ?? code) : null);
  }, [code, names]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const onAnswered = async (chatId: number) => {
    if (!code) return;
    const post = (url: string, body: object) =>
      fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
    const [notes, theses] = await Promise.allSettled([
      post("/api/stock-notes", { code, chatId }),
      post("/api/theses", { code, action: "extract", chatId }),
    ]);
    window.dispatchEvent(
      new CustomEvent("stock-notes-updated", {
        detail: {
          code,
          notes: notes.status === "fulfilled" ? notes.value : { error: String(notes.reason) },
          theses: theses.status === "fulfilled" ? theses.value : { error: String(theses.reason) },
        },
      }),
    );
  };

  const label = code ? `問 AI：${name ?? code}` : "問 AI";
  return (
    <>
      <button type="button" className={`dock-fab${open ? " hide" : ""}`} onClick={() => setOpen(true)} aria-label={label}>
        <span aria-hidden>✦</span> {label}
      </button>
      {open && <div className="dock-scrim" onClick={() => setOpen(false)} aria-hidden />}
      <aside className={`dock${open ? " open" : ""}`} aria-label="AI 助理" aria-hidden={!open}>
        <button type="button" className="dock-close" onClick={() => setOpen(false)} aria-label="關閉 AI 助理">
          ×
        </button>
        {open && (
          <AgentChat
            key={code ?? "all"}
            code={code}
            seed={seed}
            compact
            title={code ? `問 ${name ?? code}` : "問問題"}
            subtitle={code ? "會查這檔的財報、股價、籌碼，並上網找新聞與原因；回答會整理進「新聞與筆記」" : "AI 會查你的資料庫，必要時上網搜尋"}
            examples={
              code && name
                ? [`${name}最近營收和獲利的趨勢如何？`, `${name}的毛利率為什麼變化？`, `${name}跟同業比，本益比貴還便宜？`, `${name}最近一週為什麼漲／跌？`]
                : undefined
            }
            placeholder={code ? `問任何關於 ${name ?? code} 的問題（Enter 送出）` : undefined}
            onAnswered={code ? onAnswered : undefined}
          />
        )}
      </aside>
    </>
  );
}
