/**
 * 個股本益比筆記：EPS 情境與本益比位階，每次更新都存成一個新版本（pe_note_versions），不覆蓋舊的。
 * 版本來源：
 *   manual   手寫的 data/pe-notes.json（以股票代號為鍵）；檔案內容有變，下次開網頁時會存成新版本
 *   gemini   按「用 Gemini 更新」（lib/ai/peUpdate）
 *   restore  還原舊版本（複製成新的一版，中間的版本都還在）
 * 筆記只存 EPS、倍數和文字；版本另外記下當時的收盤價與近四季 EPS，之後比對才知道當時的本益比。
 */
import fs from "node:fs";
import path from "node:path";
import { getDb } from "@/lib/data/db";
import { getLatestQuote, getQuarterly } from "@/lib/data/queries";

export interface PeScenario {
  label: string;
  /** 數字、[低, 高] 區間，或 "ttm"（用資料庫的近四季 EPS） */
  eps: number | [number, number] | "ttm";
  /** base 目前採用的基準 / outdated 已過時 */
  status?: "base" | "outdated";
  note: string;
  source?: string;
  source_date?: string;
}

export interface PeLadder {
  label: string;
  eps: number;
  intro?: string;
  levels: { pe: number; zone: string; anchor: string }[];
  /** 目前本益比落在 from～to 倍之間時，「目前收盤」那一列顯示的說明；target 是 from 倍所在區間的名稱 */
  watch?: { from: number; to: number; label: string; target: string };
}

export interface PeNote {
  updated: string;
  scenarios: PeScenario[];
  ladder?: PeLadder;
}

export type PeOrigin = "manual" | "gemini" | "restore";

export interface PeVersion {
  id: number;
  /** 這檔股票的第幾版（從 1 開始） */
  no: number;
  origin: PeOrigin;
  note: PeNote;
  price: number | null;
  price_date: string | null;
  ttm_eps: number | null;
  links: { title: string; uri: string }[];
  /** 需要人工核對的地方 */
  warnings: string[];
  created_at: string;
}

const FILE = path.join(process.cwd(), "data", "pe-notes.json");

/** 近四季 EPS 合計；和個股頁首的算法一致，不足四季為 null */
export function getTtmEps(code: string): number | null {
  const last4 = getQuarterly(code).filter((q) => q.eps != null).slice(-4);
  return last4.length === 4 ? Math.round(last4.reduce((s, q) => s + (q.eps ?? 0), 0) * 100) / 100 : null;
}

/** 新到舊 */
export function listPeVersions(code: string): PeVersion[] {
  const rows = getDb()
    .prepare(
      `SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS no, origin, note, price, price_date, ttm_eps, links, warnings, created_at
       FROM pe_note_versions WHERE code = ? ORDER BY id DESC`,
    )
    .all(code) as (Omit<PeVersion, "note" | "links" | "warnings"> & { note: string; links: string | null; warnings: string | null })[];
  return rows.map((r) => ({
    ...r,
    note: JSON.parse(r.note) as PeNote,
    links: r.links ? JSON.parse(r.links) : [],
    warnings: r.warnings ? JSON.parse(r.warnings) : [],
  }));
}

export function savePeVersion(
  code: string,
  origin: PeOrigin,
  note: PeNote,
  extra: { links?: PeVersion["links"]; warnings?: string[]; llmLogId?: number | null } = {},
) {
  const quote = getLatestQuote(code);
  getDb()
    .prepare(
      `INSERT INTO pe_note_versions (code, origin, note, price, price_date, ttm_eps, links, warnings, llm_log_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      code,
      origin,
      JSON.stringify(note),
      quote?.close ?? null,
      quote?.date ?? null,
      getTtmEps(code),
      JSON.stringify(extra.links ?? []),
      JSON.stringify(extra.warnings ?? []),
      extra.llmLogId ?? null,
    );
}

export function restorePeVersion(code: string, id: number) {
  const v = listPeVersions(code).find((x) => x.id === id);
  if (!v) throw new Error("找不到這個版本");
  savePeVersion(code, "restore", v.note, { links: v.links, warnings: v.warnings });
}

/** 手寫檔的內容和上一次匯入的不同時，存成新版本 */
function importManual(code: string) {
  if (!fs.existsSync(FILE)) return;
  const all = JSON.parse(fs.readFileSync(FILE, "utf8").replace(/^\uFEFF/, "")) as Record<string, PeNote>;
  const note = all[code];
  if (!note) return;
  if (!Array.isArray(note.scenarios) || !note.updated || (note.ladder && !Array.isArray(note.ladder.levels)))
    throw new Error(`${code} 缺少 updated、scenarios 或 ladder.levels`);
  const last = getDb()
    .prepare(`SELECT note FROM pe_note_versions WHERE code = ? AND origin = 'manual' ORDER BY id DESC LIMIT 1`)
    .get(code) as { note: string } | undefined;
  if (last?.note !== JSON.stringify(note)) savePeVersion(code, "manual", note);
}

export function getPeState(code: string): { versions: PeVersion[]; error?: string } {
  let error: string | undefined;
  try {
    importManual(code);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  return { versions: listPeVersions(code), error };
}
