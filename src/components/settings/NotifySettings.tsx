"use client";

import Link from "@/components/ui/Link";
import { useState } from "react";
import type { BottomScope, NotifyKind, NotifyTypes } from "@/lib/notify/settings";
import type { MarketBottomStats } from "@/lib/signals/bottom";

interface State {
  configured: boolean;
  types: NotifyTypes;
  scope: BottomScope;
  message?: string;
  error?: string | null;
}

const pct = (v: number | null | undefined) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(1)}%`);

/** 設定 › 通知：四種通知的開關與條件、落底範圍、LINE 狀態、立即掃描 */
export default function NotifySettings({
  initial,
  holdings,
  market,
}: {
  initial: State;
  holdings: { code: string; name: string | null }[];
  market: MarketBottomStats | null;
}) {
  const [s, setS] = useState<State>(initial);
  const [busy, setBusy] = useState<string | null>(null);

  const post = async (body: object, label: string) => {
    setBusy(label);
    try {
      const res = await fetch("/api/notify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = (await res.json()) as State;
      setS((o) => ({ ...o, ...d, message: d.message, error: d.error ?? null }));
    } catch (e) {
      setS((o) => ({ ...o, error: e instanceof Error ? e.message : String(e), message: undefined }));
    } finally {
      setBusy(null);
    }
  };

  const KINDS: { kind: NotifyKind; icon: string; title: string; who: React.ReactNode; rules: React.ReactNode[] }[] = [
    {
      kind: "buy",
      icon: "▲",
      title: "買點",
      who: "自選股",
      rules: [
        <>每檔用自己在 <b>個股 › 買賣策略</b> 選的買點規則；沒選過就用那檔回測最好的規則。</>,
        "規則當天成立就通知，參考買價＝隔天收盤（法人資料收盤後才公布）。",
      ],
    },
    {
      kind: "sell",
      icon: "▼",
      title: "賣點",
      who: "自選股",
      rules: [<>每檔用自己選的賣點規則（可以選好幾個，任一個成立就通知）。</>, "參考賣價＝隔天收盤。"],
    },
    {
      kind: "bottom",
      icon: "◆",
      title: "落底",
      who: s.scope === "all" ? "全市場" : "自選股",
      rules: [
        "跌夠深：近 10 日低點比之前 60 日高點跌 ≥ 這檔的落底門檻（依這檔自己的波動，低波動股約 -15%～-20%、電子股約 -30%～-45%）。",
        "止跌：低點出現在 3～10 個交易日前，之後沒有再破底。",
        "V 形反彈：比低點反彈 ≥ 8%、站上 10 日線，但還在 20 日線之下；最近 5 日法人買超另外標 ⭐。",
      ],
    },
    {
      kind: "finance",
      icon: "!",
      title: "財報警示",
      who: "自選股",
      rules: ["月營收、EPS、毛利率、業外損益和去年同期比轉弱時，第一次出現就通知（細節見自選股頁）。"],
    },
  ];

  return (
    <section className="panel section ns" aria-labelledby="ns-h">
      <div className="panel-head">
        <h2 id="ns-h">通知</h2>
        <span className="sub">每個交易日 16:45、21:30 檢查（Windows 排程 scripts\daily-signals.bat），往回看 3 個交易日，同一個訊號只通知一次</span>
        <div className="cs-head-right">
          <button type="button" className="btn btn-inline" disabled={!!busy} onClick={() => post({ action: "scan" }, "scan")}>
            {busy === "scan" ? (
              <>
                <span className="spinner" aria-hidden />
                掃描中
              </>
            ) : (
              "立即掃描"
            )}
          </button>
        </div>
      </div>
      <div className="panel-body">
        <p className={`ns-line ${s.configured ? "ok" : ""}`}>
          {s.configured ? (
            <>
              <b>LINE 已設定</b>：有新訊號就推播給你，多檔合併成一則。
              <button type="button" className="link-btn" disabled={!!busy} onClick={() => post({ action: "test" }, "test")}>
                {busy === "test" ? "傳送中…" : "傳一則測試訊息"}
              </button>
            </>
          ) : (
            <>
              <b>LINE 尚未設定</b>：訊號仍會記在自選股頁。設定方式見下方。
            </>
          )}
        </p>
        {(s.message || s.error) && <p className={s.error ? "notice" : "ns-msg"}>{s.error ?? s.message}</p>}

        <p className="ns-who">
          通知對象是 <Link href="/watchlist">自選股</Link>（{holdings.length} 檔）
          {holdings.length > 0 && <span className="muted">：{holdings.map((h) => h.name ?? h.code).join("、")}</span>}
        </p>

        <ul className="ns-kinds">
          {KINDS.map((k) => {
            const on = s.types[k.kind];
            return (
              <li key={k.kind} className={on ? "on" : "off"}>
                <div className="ns-kind-head">
                  <span className={`ns-icon k-${k.kind}`} aria-hidden>
                    {k.icon}
                  </span>
                  <b>{k.title}</b>
                  <span className="muted">— {k.who}</span>
                  <label className="switch">
                    <input
                      type="checkbox"
                      checked={on}
                      disabled={!!busy}
                      onChange={() => post({ action: "type", kind: k.kind, on: !on }, "type")}
                      aria-label={`${k.title}通知`}
                    />
                    <span aria-hidden />
                    {on ? "通知" : "不通知"}
                  </label>
                </div>
                <ul className="ns-rules">
                  {k.rules.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
                {k.kind === "bottom" && (
                  <div className="ns-scope">
                    <span className="muted">範圍</span>
                    <div className="seg" role="group" aria-label="落底通知範圍">
                      {(["holdings", "all"] as const).map((sc) => (
                        <button key={sc} type="button" aria-pressed={s.scope === sc} disabled={!!busy || !on} onClick={() => post({ action: "scope", scope: sc }, "scope")}>
                          {sc === "holdings" ? "只看自選股" : "全市場"}
                        </button>
                      ))}
                    </div>
                    {market && market.n > 0 && (
                      <span className="muted ns-bt">
                        全市場回測：亮燈 {market.n.toLocaleString()} 次，隔天買進 20 日後平均 <b className="up">{pct(market.avg20)}</b>、上漲 {market.up20?.toFixed(0)}%（任何一天買進平均 {pct(market.base20)}）
                      </span>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        {!s.configured && (
          <details className="ca-setup">
            <summary>怎麼設定 LINE 通知（約 5 分鐘）</summary>
            <ol>
              <li>
                到{" "}
                <a href="https://developers.line.biz/console/" target="_blank" rel="noreferrer">
                  LINE Developers
                </a>{" "}
                用 LINE 帳號登入，建立 Provider，再建立一個 <b>Messaging API</b> 頻道（會一起建立 LINE 官方帳號）。
              </li>
              <li>
                在頻道的 <b>Messaging API</b> 分頁：用手機掃 QR code 把這個官方帳號加為好友；最下方 <b>Channel access token</b> 按 Issue 取得權杖。
              </li>
              <li>
                在 <b>Basic settings</b> 分頁最下方找到 <b>Your user ID</b>（U 開頭的一串字）。
              </li>
              <li>
                打開 <code>finance-web\.env.local</code> 加上兩行，存檔後重新啟動網站：
                <pre>{`LINE_CHANNEL_ACCESS_TOKEN=剛剛的權杖\nLINE_USER_ID=U開頭的ID`}</pre>
              </li>
              <li>回到這頁按「傳一則測試訊息」確認收得到。</li>
            </ol>
          </details>
        )}
      </div>
    </section>
  );
}
