"use client";

import { useState } from "react";
import { useRefresh } from "@/components/ui/useRefresh";

async function call(method: "POST" | "DELETE", code: string) {
  const res =
    method === "POST"
      ? await fetch("/api/holdings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code }),
        })
      : await fetch(`/api/holdings?code=${encodeURIComponent(code)}`, { method: "DELETE" });
  const data = (await res.json()) as { error?: string };
  if (data.error) throw new Error(data.error);
}

/** 個股頁：加入／移除自選股 */
export function HoldingToggle({ code, initial }: { code: string; initial: boolean }) {
  const [refresh, refreshing] = useRefresh();
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className={`hold-toggle${on ? " on" : ""}`}
      aria-pressed={on}
      disabled={busy || refreshing}
      aria-busy={busy || refreshing}
      onClick={async () => {
        setBusy(true);
        try {
          await call(on ? "DELETE" : "POST", code);
          setOn(!on);
          refresh();
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy || refreshing ? (
        <>
          <span className="spinner" aria-hidden />
          處理中
        </>
      ) : on ? (
        "✓ 在自選股中"
      ) : (
        "＋ 加入自選股"
      )}
    </button>
  );
}

/** 自選股頁：輸入代號加入 */
export function HoldingAdd() {
  const [refresh, refreshing] = useRefresh();
  const [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="hold-add"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!code.trim()) return;
        setBusy(true);
        setErr(null);
        try {
          await call("POST", code.trim());
          setCode("");
          refresh();
        } catch (e) {
          setErr(e instanceof Error ? e.message : String(e));
        } finally {
          setBusy(false);
        }
      }}
    >
      <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="輸入代號加入，例如 2330" aria-label="加入自選股的代號" />
      <button className="btn btn-inline" type="submit" disabled={busy || refreshing}>
        {busy || refreshing ? (
          <>
            <span className="spinner" aria-hidden />
            加入中
          </>
        ) : (
          "加入"
        )}
      </button>
      {err && <span className="down" style={{ fontSize: 13 }}>{err}</span>}
    </form>
  );
}

/** 自選股頁：移除 */
export function HoldingRemove({ code, name }: { code: string; name: string }) {
  const [refresh, refreshing] = useRefresh();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="hold-remove"
      aria-label={`把 ${name} 移出自選股`}
      title="移除"
      disabled={busy || refreshing}
      onClick={async () => {
        setBusy(true);
        await call("DELETE", code).catch(() => {});
        setBusy(false);
        refresh();
      }}
    >
      {busy || refreshing ? <span className="spinner" style={{ margin: 0 }} aria-hidden /> : "×"}
    </button>
  );
}
