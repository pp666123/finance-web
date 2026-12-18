"use client";

import { useEffect, useState } from "react";
import type { NewsItem } from "@/lib/data/news";

function when(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const mins = (Date.now() - d.getTime()) / 60000;
  if (mins < 60) return `${Math.max(1, Math.round(mins))} 分鐘前`;
  if (mins < 1440) return `${Math.round(mins / 60)} 小時前`;
  if (mins < 1440 * 7) return `${Math.round(mins / 1440)} 天前`;
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

export default function NewsPanel({
  code,
  initial,
  initialError,
  autoRefresh,
}: {
  code: string;
  initial: NewsItem[];
  initialError?: string | null;
  /** 新聞太舊：畫面出來後在背景抓最新的 */
  autoRefresh?: boolean;
}) {
  const [news, setNews] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialError ?? null);

  const refresh = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/news", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const data = (await res.json()) as { news?: NewsItem[]; error?: string };
      if (data.error) setError(data.error);
      else setNews(data.news ?? []);
    } catch (err) {
      setError(`無法連線到伺服器：${err instanceof Error ? err.message : err}`);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (autoRefresh) void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, autoRefresh]);

  return (
    <section className="panel section">
      <div className="panel-head">
        <h2>新聞</h2>
        <span className="sub">近 30 天，共 {news.length} 則</span>
        <button type="button" className="btn btn-inline" onClick={refresh} disabled={busy}>
          {busy ? (
            <>
              <span className="spinner" aria-hidden />
              抓取中
            </>
          ) : (
            "抓最新新聞"
          )}
        </button>
      </div>
      {error && <p className="notice" style={{ margin: "12px 18px" }}>抓新聞失敗：{error}</p>}
      {news.length === 0 ? (
        !error && (
          <div className="empty">
            {busy ? (
              <>
                <span className="spinner" aria-hidden />
                正在抓最新新聞…
              </>
            ) : (
              "還沒有新聞，按「抓最新新聞」。"
            )}
          </div>
        )
      ) : (
        <ul className="news-list">
          {news.map((n) => (
            <li key={n.link}>
              <a href={n.link} target="_blank" rel="noreferrer">
                {n.title}
              </a>
              <span className="news-meta" suppressHydrationWarning>
                {n.source}
                {n.source && n.published_at ? "，" : ""}
                {when(n.published_at)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
