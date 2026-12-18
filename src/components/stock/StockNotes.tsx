"use client";

/**
 * 個股 › 新聞與筆記：AI 整理的重點、可追蹤的假說、過去的問答。
 * 問問題用右下角的 AI 助理；回答後 AiDock 會在背景統整，再用 stock-notes-updated 事件把結果送過來。
 */
import { useEffect, useState } from "react";
import type { StockNote, StockQa } from "@/lib/ai/stockNotes";
import type { Thesis } from "@/lib/ai/theses";
import { RichText } from "@/components/ai/AgentChat";
import { openAiDock } from "@/components/ai/AiDock";
import Info from "@/components/ui/Info";
import ThesisPanel from "./ThesisPanel";

type Updated = {
  code: string;
  notes: { note?: StockNote; qa?: StockQa[]; error?: string };
  theses: { theses?: Thesis[]; errors?: string[]; error?: string };
};

export default function StockNotes({
  code,
  name,
  initialNote,
  initialQa,
  initialTheses,
}: {
  code: string;
  name: string;
  initialNote: StockNote | null;
  initialQa: StockQa[];
  initialTheses: Thesis[];
}) {
  const [note, setNote] = useState(initialNote);
  const [qa, setQa] = useState(initialQa);
  const [error, setError] = useState<string | null>(null);
  const [theses, setTheses] = useState(initialTheses);
  const [thBusy, setThBusy] = useState<string | null>(null);
  const [thError, setThError] = useState<string | null>(null);

  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<Updated>).detail;
      if (d.code !== code) return;
      if (d.notes.error) setError(`重點整理失敗：${d.notes.error}`);
      else {
        setError(null);
        setNote(d.notes.note ?? null);
        setQa(d.notes.qa ?? []);
      }
      if (d.theses.error) setThError(`假說追蹤失敗：${d.theses.error}`);
      else {
        setTheses(d.theses.theses ?? []);
        setThError(d.theses.errors?.length ? d.theses.errors.join("；") : null);
      }
    };
    window.addEventListener("stock-notes-updated", on);
    return () => window.removeEventListener("stock-notes-updated", on);
  }, [code]);

  const callTheses = async (body: object, label: string) => {
    setThBusy(label);
    setThError(null);
    try {
      const res = await fetch("/api/theses", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, ...body }) });
      const data = (await res.json()) as { theses?: Thesis[]; errors?: string[]; error?: string };
      if (data.error) setThError(`假說追蹤失敗：${data.error}`);
      else {
        setTheses(data.theses ?? []);
        if (data.errors?.length) setThError(data.errors.join("；"));
      }
    } catch (e) {
      setThError(`假說追蹤失敗：${e instanceof Error ? e.message : e}`);
    } finally {
      setThBusy(null);
    }
  };

  const closeThesis = async (id: number) => {
    await fetch(`/api/theses?id=${id}`, { method: "DELETE" });
    setTheses((xs) => xs.filter((t) => t.id !== id));
  };

  const clear = async () => {
    await fetch(`/api/stock-notes?code=${code}`, { method: "DELETE" });
    setNote(null);
  };

  const lines = (note?.summary ?? "")
    .split("\n")
    .map((l) => l.replace(/^-\s*/, "").trim())
    .filter(Boolean);

  return (
    <div className="notes-col">
      <section className="panel">
        <div className="panel-head">
          <h2>
            AI 整理的重點
            <Info
              label="重點整理"
              text="每問 AI 一題，會把新資訊併入這份整理：保留仍有效的、更新過時的、合併重複的。每一版都存在資料庫（stock_note_versions），下次發問時 AI 會參考這份整理。"
            />
          </h2>
          <div className="cs-head-right">
            <button type="button" className="btn btn-inline" onClick={() => openAiDock()}>
              ✦ 問 AI
            </button>
          </div>
        </div>
        <div className="panel-body">
          {error && <p className="notice" style={{ marginTop: 0 }}>{error}</p>}
          {lines.length === 0 ? (
            <p className="muted" style={{ margin: 0, fontSize: 14 }}>
              還沒有整理。按「問 AI」問第一個關於{name}的問題，AI 會把重點記在這裡。
            </p>
          ) : (
            <>
              <ul className="ask-notes">
                {lines.map((l, i) => (
                  <li key={i}>{l}</li>
                ))}
              </ul>
              <p className="ask-meta">
                根據 {note!.qa_count} 則問答整理，{note!.updated_at} 更新
                <button type="button" className="link-btn" onClick={clear}>
                  清除
                </button>
              </p>
            </>
          )}
        </div>
      </section>

      <ThesisPanel
        theses={theses}
        busy={thBusy}
        error={thError}
        onRefresh={() => callTheses({ action: "refresh", force: true }, "查詢最新數值")}
        onClose={closeThesis}
      />

      {qa.length > 0 && (
        <section className="panel">
          <details className="ask-history">
            <summary>過去的問答（{qa.length}）</summary>
            <ul>
              {qa.map((x) => (
                <li key={x.id}>
                  <details>
                    <summary>
                      <span className="ask-q">{x.question}</span>
                      <span className="ask-date">{x.created_at.slice(5, 16)}</span>
                    </summary>
                    <div className="ask-a">{x.answer ? <RichText text={x.answer} /> : null}</div>
                  </details>
                </li>
              ))}
            </ul>
          </details>
        </section>
      )}
    </div>
  );
}
