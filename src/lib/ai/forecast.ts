/**
 * 法人預估 EPS：上網查 FactSet 共識或券商預估（先用 Gemini 內建搜尋，不能用時改用新聞搜尋）
 *
 * 存資料庫：
 *   llm_log               每次呼叫的提示詞、原始回應、來源、錯誤
 *   eps_forecast_history  每次查到的預估值（不覆蓋）
 *   eps_forecast          每家公司每年最新一筆，畫面直接讀這張
 */
import { getDb } from "@/lib/data/db";
import { groundedJson, type WebLink } from "./gemini";

export interface Forecast {
  year: number;
  eps: number | null;
  source: string | null;
  source_date: string | null;
  note: string | null;
}
export type ForecastLink = WebLink;
export interface ForecastRecord extends Forecast {
  links: ForecastLink[];
  fetched_at: string;
}

export async function queryForecast(code: string, name: string): Promise<ForecastRecord[]> {
  const y = new Date().getFullYear();
  const prompt = `請用 Google 搜尋查詢台灣股票 ${code} ${name} 最新的「法人／分析師預估 EPS」（例如 FactSet 共識預估、券商研究報告、鉅亨網或經濟日報引述的法人預估）。
需要 ${y} 年與 ${y + 1} 年的全年 EPS 預估（新台幣元）。若有多個來源，優先使用最新日期的 FactSet 共識中位數；沒有就用最新的券商預估。
只回傳 JSON，不要其他文字，格式：
{"forecasts":[{"year":${y},"eps":數字或null,"source":"來源名稱","source_date":"YYYY-MM-DD 或 null","note":"簡短補充，例如最高/最低預估或目標價，可為 null"},{"year":${y + 1},...}]}
找不到可靠數字時 eps 填 null，絕對不要自己推算或編造。`;
  const { json, links, logId } = await groundedJson<{ forecasts?: Partial<Forecast>[] }>(prompt, "eps_forecast", code, `${code} ${name} 預估 EPS`);
  const num = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) ? v : v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null;
  const str = (v: unknown) => (typeof v === "string" && v.trim() && v !== "null" ? v.trim() : null);
  const forecasts: Forecast[] = (json.forecasts ?? [])
    .filter((f) => Number(f.year) >= y - 1)
    .map((f) => ({ year: Number(f.year), eps: num(f.eps), source: str(f.source), source_date: str(f.source_date), note: str(f.note) }));
  saveForecasts(code, forecasts, links, logId);
  return getForecasts(code);
}

export function saveForecasts(code: string, list: Forecast[], links: ForecastLink[], llmLogId: number | null) {
  const db = getDb();
  const latest = db.prepare(
    `INSERT INTO eps_forecast (code, year, eps, source, source_date, note, links, fetched_at)
     VALUES (@code, @year, @eps, @source, @source_date, @note, @links, datetime('now','localtime'))
     ON CONFLICT(code, year) DO UPDATE SET
       eps = excluded.eps, source = excluded.source, source_date = excluded.source_date,
       note = excluded.note, links = excluded.links, fetched_at = excluded.fetched_at`,
  );
  const history = db.prepare(
    `INSERT INTO eps_forecast_history (code, year, eps, source, source_date, note, llm_log_id)
     VALUES (@code, @year, @eps, @source, @source_date, @note, @llm_log_id)`,
  );
  const linksJson = JSON.stringify(links);
  db.transaction(() => {
    for (const f of list) {
      latest.run({ code, ...f, links: linksJson });
      history.run({ code, ...f, llm_log_id: llmLogId });
    }
  })();
}

export function getForecasts(code: string): ForecastRecord[] {
  const rows = getDb()
    .prepare(
      `SELECT year, eps, source, source_date, note, links, fetched_at FROM eps_forecast
       WHERE code = ? AND year >= ? ORDER BY year`,
    )
    .all(code, new Date().getFullYear()) as (Forecast & { links: string | null; fetched_at: string })[];
  return rows.map((r) => ({ ...r, links: r.links ? (JSON.parse(r.links) as ForecastLink[]) : [] }));
}

export interface ForecastHistoryRow {
  year: number;
  eps: number | null;
  source: string | null;
  source_date: string | null;
  created_at: string;
}

/** 歷次查詢的預估值，用來看法人預估的變化 */
export function getForecastHistory(code: string): ForecastHistoryRow[] {
  return getDb()
    .prepare(
      `SELECT year, eps, source, source_date, created_at FROM eps_forecast_history
       WHERE code = ? ORDER BY created_at DESC, year LIMIT 40`,
    )
    .all(code) as ForecastHistoryRow[];
}
