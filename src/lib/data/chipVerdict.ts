/**
 * 籌碼判定的版本：每次判定都新增一筆（chip_verdict_versions），不覆蓋舊的。
 *   manual   手寫的 data/chip-verdict.json（以股票代號為鍵）；內容有變，下次開網頁時存成新版本
 *   gemini   官方數字由程式抓，燈號與解讀由 Gemini 判定（lib/ai/chipJudge）
 *   restore  還原舊版本
 */
import fs from "node:fs";
import path from "node:path";
import { getDb } from "@/lib/data/db";
import { getLatestQuote } from "@/lib/data/queries";

export type Light = "red" | "yellow" | "green";
export const LIGHTS: Light[] = ["red", "yellow", "green"];

export interface ChipMetric {
  label: string;
  /** 這個數字的基準日；各來源公布時間不同，要分開標 */
  date?: string;
  value: string;
  detail?: string;
  /** 官方資料沒有、從上一版沿用的數字 */
  carried?: boolean;
}

export interface ChipDimension {
  title: string;
  scope: string;
  light: Light;
  /** 為什麼是這個燈號 */
  reason?: string;
  metrics: ChipMetric[];
  reading: string;
  /** 還沒公布、需要再核對的資料 */
  pending?: string;
  /** 後續要盯的門檻 */
  watch?: string;
}

/** 動態預警：現在在哪一級，以及升級、轉黃、轉紅的條件（門檻由 Gemini 依判定標準擬定） */
export interface ChipMonitor {
  light: Light;
  reason: string;
  green: string;
  yellow: string;
  red: string;
  upgrade?: string;
}

export interface ChipVerdict {
  updated: string;
  /** 籌碼數字的基準日（最近一個法人資料已公布的交易日） */
  basis?: string;
  /** 用哪一份判定標準；比對時標準不同要提醒 */
  criteria?: string;
  /** 判定用的 Gemini 模型 */
  model?: string;
  /** 收盤價與月線等價位 */
  levels?: ChipMetric[];
  monitor?: ChipMonitor;
  light: Light;
  title: string;
  /** 標題括號裡的一句話：籌碼乾淨度、誰承接誰賣、有沒有假買超 */
  tagline?: string;
  summary: string;
  pros: string[];
  cons: string[];
  dimensions: ChipDimension[];
}

export interface ChipVersion {
  id: number;
  no: number;
  origin: "manual" | "gemini" | "restore";
  note: ChipVerdict;
  price: number | null;
  price_date: string | null;
  warnings: string[];
  created_at: string;
}

const FILE = path.join(process.cwd(), "data", "chip-verdict.json");

/** 新到舊 */
export function listChipVersions(code: string): ChipVersion[] {
  const rows = getDb()
    .prepare(
      `SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS no, origin, note, price, price_date, warnings, created_at
       FROM chip_verdict_versions WHERE code = ? ORDER BY id DESC`,
    )
    .all(code) as (Omit<ChipVersion, "note" | "warnings"> & { note: string; warnings: string | null })[];
  return rows.map((r) => ({ ...r, note: JSON.parse(r.note) as ChipVerdict, warnings: r.warnings ? JSON.parse(r.warnings) : [] }));
}

export function saveChipVersion(code: string, origin: ChipVersion["origin"], note: ChipVerdict, warnings: string[] = [], llmLogId: number | null = null) {
  const quote = getLatestQuote(code);
  getDb()
    .prepare(
      `INSERT INTO chip_verdict_versions (code, origin, light, note, price, price_date, warnings, llm_log_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(code, origin, note.light, JSON.stringify(note), quote?.close ?? null, quote?.date ?? null, JSON.stringify(warnings), llmLogId);
}

export function restoreChipVersion(code: string, id: number) {
  const v = listChipVersions(code).find((x) => x.id === id);
  if (!v) throw new Error("找不到這個版本");
  saveChipVersion(code, "restore", v.note, v.warnings);
}

function importManual(code: string) {
  if (!fs.existsSync(FILE)) return;
  const all = JSON.parse(fs.readFileSync(FILE, "utf8").replace(/^\uFEFF/, "")) as Record<string, ChipVerdict>;
  const v = all[code];
  if (!v) return;
  if (!v.updated || ![v.pros, v.cons, v.dimensions].every(Array.isArray) || !v.dimensions.every((d) => Array.isArray(d.metrics)))
    throw new Error(`${code} 缺少 updated、pros、cons、dimensions 或 metrics`);
  if (![v.light, ...v.dimensions.map((d) => d.light)].every((l) => LIGHTS.includes(l))) throw new Error(`${code} 的 light 只能是 red、yellow 或 green`);
  const last = getDb()
    .prepare(`SELECT note FROM chip_verdict_versions WHERE code = ? AND origin = 'manual' ORDER BY id DESC LIMIT 1`)
    .get(code) as { note: string } | undefined;
  if (last?.note !== JSON.stringify(v)) saveChipVersion(code, "manual", v);
}

export function getChipState(code: string): { versions: ChipVersion[]; error?: string } {
  let error: string | undefined;
  try {
    importManual(code);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  return { versions: listChipVersions(code), error };
}
