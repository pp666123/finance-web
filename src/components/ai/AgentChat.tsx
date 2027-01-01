"use client";

import Link from "@/components/ui/Link";
import { useEffect, useRef, useState } from "react";
import type { AgentStep, WebMode } from "@/lib/ai/agent";

interface Msg {
  role: "user" | "model";
  text: string;
  steps?: AgentStep[];
  error?: boolean;
}

const EXAMPLES = [
  "我的持股裡哪一檔 9 月營收年增最多？",
  "各方面都在同業前 30% 的公司",
  "回測：近 3 月營收年增 > 20%、本益比 < 15，每月取前 10 檔",
  "投信最近連續買超的成長股有哪些？",
];


/** 把 AI 回答裡常見的 Markdown（粗體、條列、標題、連結）轉成畫面元素；只處理這幾種，不執行任何 HTML */
const LINK_RE = /(\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>()（）「」，。]+)/g;
function links(text: string, key: string) {
  return text.split(LINK_RE).map((p, i) => {
    const md = p.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
    const url = md ? md[2] : /^https?:\/\//.test(p) ? p.replace(/[.,;:]+$/, "") : null;
    if (!url) return p;
    let label = md ? md[1] : url;
    if (!md) {
      try {
        const u = new URL(url);
        label = u.hostname.replace(/^www\./, "") + (u.pathname.length > 1 ? u.pathname.slice(0, 24) + (u.pathname.length > 24 ? "…" : "") : "");
      } catch {
        /* 保留原文 */
      }
    }
    return (
      <a key={`${key}-${i}`} href={url} target="_blank" rel="noreferrer noopener" className="rt-link">
        {label}
      </a>
    );
  });
}
function inline(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((p, i) =>
    p.startsWith("**") && p.endsWith("**") ? <strong key={i}>{links(p.slice(2, -2), `b${i}`)}</strong> : links(p, `t${i}`),
  );
}

/** 回答下方列出的網路來源（搜尋結果與讀過的網頁，去除重複） */
function Sources({ steps }: { steps: AgentStep[] }) {
  const seen = new Set<string>();
  const list = steps
    .filter((s) => (s.tool === "web_search" || s.tool === "read_url") && !s.error)
    .flatMap((s) => s.sources ?? [])
    .filter((x) => (seen.has(x.uri) ? false : (seen.add(x.uri), true)));
  const searched = steps.some((s) => s.tool === "web_search" || s.tool === "read_url");
  if (!searched) return null;
  return (
    <div className="agent-sources">
      <span className="agent-web-tag">🌐 有上網查詢</span>
      {list.slice(0, 8).map((x) => (
        <a key={x.uri} href={x.uri} target="_blank" rel="noreferrer noopener" title={x.uri}>
          {x.title}
        </a>
      ))}
    </div>
  );
}

const WEB_LABEL: Record<WebMode, string> = { auto: "自動", always: "一定上網查", off: "不上網" };

export function RichText({ text }: { text: string }) {
  const blocks: React.ReactNode[] = [];
  let list: { level: number; text: string }[] = [];
  const flush = () => {
    if (!list.length) return;
    const items = list;
    list = [];
    blocks.push(
      <ul key={`l${blocks.length}`} className="rt-list">
        {items.map((it, i) => (
          <li key={i} style={{ marginLeft: it.level * 16 }}>
            {inline(it.text)}
          </li>
        ))}
      </ul>,
    );
  };
  for (const raw of text.split("\n")) {
    const m = raw.match(/^(\s*)([*\-•]|\d+\.)\s+(.*)$/);
    if (m) {
      list.push({ level: Math.min(3, Math.floor(m[1].replace(/\t/g, "  ").length / 2)), text: m[3] });
      continue;
    }
    flush();
    const line = raw.trim();
    if (!line) continue;
    const h = line.match(/^#{1,4}\s+(.*)$/);
    blocks.push(
      h ? (
        <p key={`h${blocks.length}`} className="rt-h">
          {inline(h[1])}
        </p>
      ) : (
        <p key={`p${blocks.length}`}>{inline(line)}</p>
      ),
    );
  }
  flush();
  return <div className="rt">{blocks}</div>;
}

const PHASES = ["正在理解問題", "正在查資料庫", "正在上網搜尋", "正在整理答案", "快好了"];

/** 等待回覆時的動畫：跳動的點 + 經過秒數 */
function Thinking() {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const phase = PHASES[Math.min(Math.floor(sec / 6), PHASES.length - 1)];
  return (
    <div className="agent-msg model thinking" role="status">
      <span className="dots" aria-hidden>
        <i />
        <i />
        <i />
      </span>
      <span>{phase}</span>
      <span className="muted num">{sec} 秒</span>
    </div>
  );
}

interface Props {
  /** 個股模式：AI 預設針對這檔股票回答，問答會歸到這檔 */
  code?: string;
  title?: string;
  subtitle?: string;
  examples?: string[];
  placeholder?: string;
  /** 每次回答完成後呼叫（個股模式用來觸發重點統整） */
  onAnswered?: (chatId: number) => void;
  /** 打開時自動送出的問題 */
  seed?: string;
  /** 放在側邊對話框裡：不畫外框 */
  compact?: boolean;
}

export default function AgentChat({
  code,
  title = "問問題",
  subtitle = "AI 會查你的資料庫，必要時上網搜尋",
  examples = EXAMPLES,
  placeholder = "例如：哪些公司連續 6 個月營收年增超過 20%？（Enter 送出，Shift+Enter 換行）",
  onAnswered,
  seed,
  compact = false,
}: Props = {}) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [web, setWeb] = useState<WebMode>("auto");
  useEffect(() => {
    try {
      const v = localStorage.getItem("agent-web");
      if (v === "auto" || v === "always" || v === "off") setWeb(v);
    } catch {
      /* 無法存取就用預設 */
    }
  }, []);
  const pickWeb = (v: WebMode) => {
    setWeb(v);
    try {
      localStorage.setItem("agent-web", v);
    } catch {
      /* 忽略 */
    }
  };
  const sessionRef = useRef<string>("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [msgs, busy]);

  const ask = async (q: string) => {
    const question = q.trim();
    if (!question || busy) return;
    if (!sessionRef.current) sessionRef.current = crypto.randomUUID();
    const history = msgs.filter((m) => !m.error).map((m) => ({ role: m.role, text: m.text }));
    setMsgs((m) => [...m, { role: "user", text: question }]);
    setInput("");
    setBusy(true);
    try {
      const res = await fetch("/api/agent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question, history, sessionId: sessionRef.current, code, web }),
      });
      const data = (await res.json()) as { answer?: string; steps?: AgentStep[]; chatId?: number; error?: string };
      if (!data.error && data.chatId && onAnswered) onAnswered(data.chatId);
      setMsgs((m) => [
        ...m,
        data.error
          ? { role: "model", text: data.error, error: true }
          : { role: "model", text: data.answer || "（沒有回答）", steps: data.steps },
      ]);
    } catch (err) {
      setMsgs((m) => [
        ...m,
        { role: "model", text: `無法連線到伺服器：${err instanceof Error ? err.message : err}`, error: true },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const seeded = useRef(false);
  useEffect(() => {
    if (seed && !seeded.current) {
      seeded.current = true;
      void ask(seed);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed]);

  return (
    <section className={compact ? "agent compact" : "panel section agent"}>
      <div className="panel-head">
        <h2>{title}</h2>
        <span className="sub">{subtitle}</span>
        <div className="seg agent-web" role="group" aria-label="網路搜尋">
          <span className="agent-web-label" aria-hidden>
            🌐 網路
          </span>
          {(["auto", "always", "off"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={web === k} onClick={() => pickWeb(k)} disabled={busy}
              title={k === "auto" ? "AI 自己判斷：問原因、新聞、展望時會上網" : k === "always" ? "每題都先上網找最新資訊" : "只用本機資料庫回答"}>
              {WEB_LABEL[k]}
            </button>
          ))}
        </div>
        {msgs.length > 0 && (
          <button type="button" className="btn btn-inline" onClick={() => setMsgs([])} disabled={busy}>
            清除對話
          </button>
        )}
      </div>

      {msgs.length > 0 && (
        <div className="agent-log" aria-live="polite">
          {msgs.map((m, i) => (
            <div key={i} className={`agent-msg ${m.role}${m.error ? " error" : ""}`}>
              <div className="agent-text">{m.role === "model" && !m.error ? <RichText text={m.text} /> : m.text}</div>
              {m.steps && <Sources steps={m.steps} />}
              {m.steps && m.steps.length > 0 && (
                <details className="agent-steps">
                  <summary>查詢過程（{m.steps.length} 步）</summary>
                  <ol>
                    {m.steps.map((s, j) => (
                      <li key={j}>
                        <span className="muted">
                          {
                            {
                              query_database: "SQL",
                              web_search: "網路搜尋",
                              read_url: "讀取網頁",
                              run_backtest: "回測",
                              save_strategy: "儲存策略",
                            }[s.tool]
                          }
                        </span>
                        <pre>{s.input}</pre>
                        {s.error ? (
                          <span className="down">錯誤：{s.error}</span>
                        ) : s.tool === "run_backtest" || s.tool === "save_strategy" ? (
                          <span className="muted">
                            {s.summary}
                            {s.link && (
                              <>
                                {" "}
                                <Link href={s.link}>在策略頁打開</Link>
                              </>
                            )}
                          </span>
                        ) : s.tool === "query_database" ? (
                          <span className="muted">回傳 {s.rows} 列</span>
                        ) : s.tool === "read_url" ? (
                          <span className="muted">
                            {s.summary}{" "}
                            {(s.sources ?? []).map((src, k) => (
                              <a key={k} href={src.uri} target="_blank" rel="noreferrer noopener">
                                {src.title}
                              </a>
                            ))}
                          </span>
                        ) : (
                          <span className="muted">
                            {(s.sources ?? []).map((src, k) => (
                              <a key={k} href={src.uri} target="_blank" rel="noreferrer noopener" style={{ marginRight: 10 }}>
                                {src.title}
                              </a>
                            ))}
                          </span>
                        )}
                      </li>
                    ))}
                  </ol>
                </details>
              )}
            </div>
          ))}
          {busy && <Thinking />}
          <div ref={endRef} />
        </div>
      )}

      {msgs.length === 0 && (
        <div className="agent-examples">
          {examples.map((e) => (
            <button key={e} type="button" onClick={() => ask(e)} disabled={busy}>
              {e}
            </button>
          ))}
        </div>
      )}

      <form
        className="agent-input"
        onSubmit={(e) => {
          e.preventDefault();
          ask(input);
        }}
      >
        <textarea
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              ask(input);
            }
          }}
          rows={2}
          placeholder={placeholder}
          aria-label="輸入問題"
        />
        <button className="btn btn-inline" type="submit" disabled={busy || !input.trim()}>
          {busy ? (
            <>
              <span className="spinner" aria-hidden />
              查詢中
            </>
          ) : (
            "送出"
          )}
        </button>
      </form>
    </section>
  );
}
