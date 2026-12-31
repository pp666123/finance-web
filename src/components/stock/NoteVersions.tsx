"use client";

/** 筆記版本的共用介面：更新、選版本、比對、還原（本益比、籌碼判定共用） */
import { useState } from "react";
import Info from "@/components/ui/Info";

const ORIGIN = { manual: "手寫", gemini: "Gemini", restore: "還原" } as const;

export interface NoteVersion {
  id: number;
  no: number;
  origin: keyof typeof ORIGIN;
  warnings: string[];
  created_at: string;
}

export function useNoteVersions<V extends NoteVersion>(api: string, code: string, initial: V[]) {
  const [versions, setVersions] = useState(initial); // 新到舊
  const [viewId, setViewId] = useState<number | null>(null); // null = 最新版
  const [compareId, setCompareId] = useState<number | null>(null);
  const [busy, setBusy] = useState<null | "gemini" | "restore">(null);
  const [error, setError] = useState<string | null>(null);

  const latest = versions[0] as V | undefined;
  const view = versions.find((v) => v.id === viewId) ?? latest;
  const other = versions.find((v) => v.id === compareId && v.id !== view?.id);

  // 選到正在比對的那一版時，兩邊對調，不要讓比對消失
  const pickView = (id: number) => {
    if (id === other?.id) setCompareId(view?.id ?? null);
    setViewId(id);
  };

  const call = async (kind: "gemini" | "restore", body: object) => {
    setBusy(kind);
    setError(null);
    try {
      const res = await fetch(api, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, ...body }),
      });
      const data = (await res.json()) as { versions?: V[]; error?: string };
      if (data.error || !data.versions) setError(data.error ?? "更新失敗");
      else {
        setVersions(data.versions);
        setViewId(null);
        // 更新完直接和上一版比對
        setCompareId(data.versions[1]?.id ?? null);
      }
    } catch (err) {
      setError(`無法連線到伺服器：${err instanceof Error ? err.message : err}`);
    } finally {
      setBusy(null);
    }
  };

  /** 比對的兩版，a 較舊、b 較新 */
  const pair = view && other ? (other.id < view.id ? { a: other, b: view } : { a: view, b: other }) : null;
  return { versions, latest, view, other, live: view === latest, busy, error, pair, pickView, setCompareId, call };
}

const optionText = (v: NoteVersion, latest: boolean) =>
  `第 ${v.no} 版｜${v.created_at.slice(0, 16)}｜${ORIGIN[v.origin]}${latest ? "（最新）" : ""}`;

export function VersionPanel<V extends NoteVersion>({
  s,
  title,
  info,
  labels,
  file,
  fileError,
  children,
}: {
  s: ReturnType<typeof useNoteVersions<V>>;
  title: string;
  info: string;
  labels: { create: string; update: string; busy: string; empty: string };
  file: string;
  fileError?: string;
  children?: React.ReactNode;
}) {
  const { versions, latest, view, other, live, busy, error, pickView, setCompareId, call } = s;
  return (
    <section className="panel section" aria-labelledby="pv-h">
      <div className="panel-head">
        <h2 id="pv-h">
          {title}
          <Info label={title} text={info} />
        </h2>
        <span className="sub">{versions.length ? `共 ${versions.length} 版` : "還沒有資料"}</span>
        <button type="button" className="btn btn-inline" onClick={() => call("gemini", {})} disabled={!!busy}>
          {busy === "gemini" ? (
            <>
              <span className="spinner" aria-hidden />
              {labels.busy}
            </>
          ) : versions.length ? (
            labels.update
          ) : (
            labels.create
          )}
        </button>
      </div>
      {error && <p className="notice pe-notice">{error}</p>}
      {fileError && (
        <p className="notice pe-notice">
          讀不到手寫內容，請檢查 <code>{file}</code>：{fileError}
        </p>
      )}
      {view ? (
        <>
          <div className="pe-bar">
            <label>
              檢視
              <select value={view.id} onChange={(e) => pickView(Number(e.target.value))}>
                {versions.map((v) => (
                  <option key={v.id} value={v.id}>{optionText(v, v === latest)}</option>
                ))}
              </select>
            </label>
            <label>
              比對
              <select
                value={other?.id ?? ""}
                onChange={(e) => setCompareId(e.target.value ? Number(e.target.value) : null)}
                disabled={versions.length < 2}
              >
                <option value="">{versions.length < 2 ? "有兩版以上才能比對" : "不比對"}</option>
                {versions.filter((v) => v.id !== view.id).map((v) => (
                  <option key={v.id} value={v.id}>{optionText(v, v === latest)}</option>
                ))}
              </select>
            </label>
            {!live && (
              <button type="button" className="btn btn-inline" onClick={() => call("restore", { restore: view.id })} disabled={!!busy}>
                {busy === "restore" ? "還原中" : "還原成這一版"}
              </button>
            )}
          </div>
          {view.warnings.length > 0 && (
            <div className="notice pe-notice">
              <b>這一版需要核對</b>
              <ul>
                {view.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </div>
          )}
          {children}
        </>
      ) : (
        <div className="empty">{labels.empty}</div>
      )}
    </section>
  );
}

/** 新版文字；有改過的話，上面用刪除線列出舊版 */
export function TextDiff({ a, b }: { a?: string; b?: string }) {
  if ((a ?? "") === (b ?? "")) return <>{b || "—"}</>;
  return (
    <>
      {a && <del className="pe-old">{a}</del>}
      {b && <ins className="pe-new">{b}</ins>}
    </>
  );
}
