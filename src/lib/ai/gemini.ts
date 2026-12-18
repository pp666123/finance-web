/**
 * Gemini API 共用呼叫：所有 AI 功能（AI 助理、重點整理、假說、法人預估）都經過這裡。
 *
 * 設定（.env.local）：
 *   GEMINI_API_KEY=金鑰（必填）
 *   GEMINI_MODEL=使用的模型；可以寫好幾個、用逗號分隔，前一個不能用時依序換下一個（沒設才用 DEFAULT_MODELS）
 *   GEMINI_AGENT_MODEL=AI 助理專用的模型清單（選填，沒設就跟 GEMINI_MODEL 一樣）
 *
 * 遇到錯誤時：
 *   - 模型太忙（503／500）或每分鐘次數超過（429，Google 會附等待秒數）：等一下自動重試
 *   - 模型不存在或已下架（404）、今天的額度用完（429 沒有每分鐘的說明）：換清單裡的下一個模型，
 *     並記住這個模型今天不能用（太平洋時間午夜、台灣時間下午 4 點重置）
 *   - Google 搜尋功能不能用（免費方案的 Gemini 3 系列沒有搜尋額度）：丟出 SearchUnavailable，
 *     呼叫的地方改用免費的新聞搜尋（lib/ai/freeSearch）
 * 每一次嘗試都寫入 llm_log（成功或失敗、用哪個模型）。
 */
import { getDb } from "@/lib/data/db";

/** 2026/12：gemini-2.5-flash 已過下架日（2026/10/16），改用 3 系列；flash-lite 的免費額度比較多 */
export const DEFAULT_MODELS = ["gemini-3.5-flash", "gemini-3.1-flash-lite"];

const list = (v: string | undefined) =>
  (v ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

export const MODELS = list(process.env.GEMINI_MODEL).length ? list(process.env.GEMINI_MODEL) : DEFAULT_MODELS;
export const AGENT_MODELS = list(process.env.GEMINI_AGENT_MODEL).length ? list(process.env.GEMINI_AGENT_MODEL) : MODELS;
/** 舊程式相容：第一個模型 */
export const MODEL = MODELS[0];

const BASE = (process.env.GEMINI_API_BASE ?? "https://generativelanguage.googleapis.com/v1beta").replace(/\/$/, "");
const API = (model: string) => `${BASE}/models/${model}:generateContent`;

// ---------- 型別 ----------

export type Part = {
  text?: string;
  thought?: boolean;
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: unknown };
  thoughtSignature?: string;
};
export type Content = { role: "user" | "model"; parts: Part[] };
export interface Candidate {
  content?: Content;
  finishReason?: string;
  groundingMetadata?: { groundingChunks?: { web?: { uri?: string; title?: string } }[] };
}
interface ApiErr {
  code?: number;
  message?: string;
  status?: string;
  details?: { "@type"?: string; violations?: { quotaId?: string; quotaMetric?: string; quotaValue?: string }[]; retryDelay?: string }[];
}

export interface WebLink {
  title: string;
  uri: string;
}

// ---------- 錯誤分類 ----------

export type GeminiErrorKind = "no_key" | "bad_key" | "model_gone" | "quota_minute" | "quota_day" | "busy" | "search_unavailable" | "bad_request" | "network";

export class GeminiError extends Error {
  constructor(
    public kind: GeminiErrorKind,
    message: string,
    public model?: string,
    public retryAfterSec?: number,
  ) {
    super(message);
  }
}

/** 給使用者看的中文說明 */
export function friendlyError(err: unknown): string {
  if (!(err instanceof GeminiError)) return err instanceof Error ? err.message : String(err);
  switch (err.kind) {
    case "no_key":
      return "尚未設定 GEMINI_API_KEY：在 finance-web\\.env.local 加上金鑰後重新啟動網站。";
    case "bad_key":
      return "Gemini 金鑰無效或沒有權限：到 Google AI Studio 確認金鑰，或重新建立一把。";
    case "model_gone":
      return `模型 ${err.model ?? ""} 已下架或不存在：在 .env.local 的 GEMINI_MODEL 換成現行的模型名稱，存檔後重新啟動網站。`;
    case "quota_day":
      return `${err.model ?? MODELS.join("、")} 今天的免費額度用完了，台灣時間下午 4 點重置；或在 .env.local 的 GEMINI_MODEL 換別的模型。`;
    case "quota_minute":
      return "Gemini 每分鐘的次數超過免費上限，等一分鐘再試。";
    case "busy":
      return "Gemini 目前太忙（Google 端的暫時問題），過幾分鐘再試。";
    case "search_unavailable":
      return "這個金鑰不能用 Gemini 內建的 Google 搜尋（免費方案的 Gemini 3 系列沒有搜尋額度），已改用新聞搜尋。";
    case "network":
      return `連不到 Gemini：${err.message}`;
    default:
      return `Gemini 回應錯誤：${err.message}`;
  }
}

/** 下一個太平洋時間午夜（Gemini 每日額度重置時間） */
function nextPacificMidnight(now = Date.now()): number {
  const la = new Date(new Date(now).toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
  const msIntoDay = ((la.getHours() * 60 + la.getMinutes()) * 60 + la.getSeconds()) * 1000;
  return now + (24 * 3600 * 1000 - msIntoDay) + 60_000;
}

function classify(status: number, err: ApiErr | undefined, raw: string, model: string, withSearch: boolean): GeminiError {
  const msg = err?.message ?? raw.slice(0, 300);
  if (status === 401 || status === 403 || /API key not valid|permission/i.test(msg)) {
    if (withSearch && /search|grounding/i.test(msg)) return new GeminiError("search_unavailable", msg, model);
    return new GeminiError("bad_key", msg, model);
  }
  if (status === 404 || /not found|no longer available|is not supported for generateContent|deprecated/i.test(msg))
    return new GeminiError("model_gone", msg, model);
  if (status === 429) {
    const v = err?.details?.flatMap((d) => d.violations ?? []) ?? [];
    const delay = err?.details?.find((d) => d.retryDelay)?.retryDelay;
    const sec = delay ? Number.parseFloat(delay) : undefined;
    if (v.some((x) => /PerMinute/i.test(x.quotaId ?? "") || /per minute/i.test(msg))) return new GeminiError("quota_minute", msg, model, sec);
    // 帶搜尋工具時沒寫明是哪一項：先當成搜尋額度不足，不搜尋再試一次就知道
    if (withSearch && !v.some((x) => /generate_content/i.test(x.quotaMetric ?? ""))) return new GeminiError("search_unavailable", msg, model);
    return new GeminiError("quota_day", msg, model);
  }
  if (status === 400 && withSearch && /search|grounding|tool/i.test(msg)) return new GeminiError("search_unavailable", msg, model);
  if (status === 500 || status === 503 || /overloaded|high demand|unavailable/i.test(msg)) return new GeminiError("busy", msg, model);
  return new GeminiError("bad_request", `${status}：${msg}`, model);
}

// ---------- 今天不能用的模型（記在記憶體；重新啟動網站就重來） ----------

type Blocks = { model: Map<string, number>; search: Map<string, number> };
const g = globalThis as { __geminiBlocks?: Blocks };
const blocks: Blocks = (g.__geminiBlocks ??= { model: new Map(), search: new Map() });
const blocked = (m: Map<string, number>, model: string) => (m.get(model) ?? 0) > Date.now();

// ---------- llm_log ----------

export interface LlmLog {
  purpose: string;
  code: string | null;
  model: string;
  prompt: string;
  response_text?: string | null;
  response_json?: string | null;
  parsed_json?: string | null;
  sources?: string | null;
  status: "ok" | "error";
  error?: string | null;
  duration_ms: number;
}

export function writeLlmLog(log: LlmLog): number {
  const info = getDb()
    .prepare(
      `INSERT INTO llm_log (purpose, code, model, prompt, response_text, response_json, parsed_json, sources, status, error, duration_ms)
       VALUES (@purpose, @code, @model, @prompt, @response_text, @response_json, @parsed_json, @sources, @status, @error, @duration_ms)`,
    )
    .run({ response_text: null, response_json: null, parsed_json: null, sources: null, error: null, ...log });
  return Number(info.lastInsertRowid);
}

// ---------- 呼叫 ----------

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const textOf = (c: Candidate | undefined) =>
  (c?.content?.parts ?? [])
    .filter((p) => !p.thought)
    .map((p) => p.text ?? "")
    .join("")
    .trim();

export interface CallOpts {
  /** generateContent 的 body（不含 model） */
  body: Record<string, unknown>;
  purpose: string;
  code?: string | null;
  /** 寫進 llm_log 的提示詞（太長的 body 不用整份存） */
  promptForLog: string;
  models?: string[];
  /** 這次有用 Google 搜尋工具 */
  search?: boolean;
  /**
   * 簡單的整理、抽取工作：把模型的「思考」調到最低，快很多（gemini-3.5-flash 預設會想很久，
   * 整理一份新聞要 50～80 秒；調低後通常 10 秒內）。模型不支援這個設定時自動拿掉再試。
   */
  light?: boolean;
}

/** 這些模型不接受 thinkingConfig（試過一次被拒就記下來） */
const noThinking = ((globalThis as { __geminiNoThinking?: Set<string> }).__geminiNoThinking ??= new Set());

function bodyFor(o: CallOpts, model: string): Record<string, unknown> {
  if (!o.light || noThinking.has(model)) return o.body;
  const gc = (o.body.generationConfig ?? {}) as Record<string, unknown>;
  // 2.x 用 thinkingBudget（0 = 不思考）；3 系列用 thinkingLevel
  const thinkingConfig = /gemini-2\./.test(model) ? { thinkingBudget: 0 } : { thinkingLevel: "low" };
  return { ...o.body, generationConfig: { ...gc, thinkingConfig } };
}

export interface CallResult {
  cand: Candidate | undefined;
  text: string;
  model: string;
  logId: number;
  links: WebLink[];
}

/** 依序試模型清單；每個模型遇到暫時性錯誤最多重試 2 次 */
export async function callGemini(o: CallOpts): Promise<CallResult> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new GeminiError("no_key", "尚未設定 GEMINI_API_KEY");
  const models = o.models ?? MODELS;
  const usable = models.filter((m) => !blocked(blocks.model, m) && !(o.search && blocked(blocks.search, m)));
  if (!usable.length) {
    if (o.search && models.some((m) => !blocked(blocks.model, m))) throw new GeminiError("search_unavailable", "今天的 Google 搜尋額度不能用");
    throw new GeminiError("quota_day", "今天所有模型都不能用", models.join("、"));
  }
  let last: GeminiError | null = null;
  for (const model of usable) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const t0 = Date.now();
      let raw = "";
      try {
        let res: Response;
        try {
          res = await fetch(API(model), {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-goog-api-key": key },
            body: JSON.stringify(bodyFor(o, model)),
            signal: AbortSignal.timeout(90_000),
          });
        } catch (e) {
          throw new GeminiError("network", e instanceof Error ? e.message : String(e), model);
        }
        raw = await res.text();
        let data: { candidates?: Candidate[]; error?: ApiErr } = {};
        try {
          data = JSON.parse(raw);
        } catch {
          /* 不是 JSON：交給下面判斷 */
        }
        if (!res.ok) throw classify(res.status, data.error, raw, model, !!o.search);
        const cand = data.candidates?.[0];
        const text = textOf(cand);
        const seen = new Set<string>();
        const links: WebLink[] = [];
        for (const c of cand?.groundingMetadata?.groundingChunks ?? [])
          if (c.web?.uri && !seen.has(c.web.uri)) {
            seen.add(c.web.uri);
            links.push({ uri: c.web.uri, title: c.web.title ?? c.web.uri });
          }
        blocks.model.delete(model);
        if (o.search) blocks.search.delete(model);
        const logId = writeLlmLog({
          purpose: o.purpose,
          code: o.code ?? null,
          model,
          prompt: o.promptForLog,
          response_text: text,
          response_json: raw,
          sources: links.length ? JSON.stringify(links.slice(0, 8)) : null,
          status: "ok",
          duration_ms: Date.now() - t0,
        });
        return { cand, text, model, logId, links: links.slice(0, 8) };
      } catch (e) {
        const err = e instanceof GeminiError ? e : new GeminiError("bad_request", e instanceof Error ? e.message : String(e), model);
        last = err;
        writeLlmLog({
          purpose: o.purpose,
          code: o.code ?? null,
          model,
          prompt: o.promptForLog,
          response_json: raw || null,
          status: "error",
          error: `[${err.kind}] ${err.message}`.slice(0, 2000),
          duration_ms: Date.now() - t0,
        });
        if (err.kind === "bad_request" && o.light && !noThinking.has(model) && /thinking/i.test(err.message)) {
          noThinking.add(model); // 這個模型不支援調整思考：拿掉設定馬上再試
          continue;
        }
        if (err.kind === "no_key" || err.kind === "bad_key" || err.kind === "bad_request") throw err;
        // 等了 90 秒還沒回應：同一個模型再等一次多半也一樣，直接換下一個模型
        if (err.kind === "network" && /timeout|aborted/i.test(err.message)) break;
        if (err.kind === "search_unavailable") {
          blocks.search.set(model, nextPacificMidnight());
          break; // 換下一個模型試搜尋
        }
        if (err.kind === "model_gone") {
          blocks.model.set(model, Date.now() + 7 * 24 * 3600 * 1000);
          break;
        }
        if (err.kind === "quota_day") {
          blocks.model.set(model, nextPacificMidnight());
          break;
        }
        // 暫時性：每分鐘額度、太忙、網路
        const wait = err.kind === "quota_minute" ? Math.min((err.retryAfterSec ?? 20) + 1, 35) : attempt === 0 ? 2 : 6;
        if (err.kind === "quota_minute" && (err.retryAfterSec ?? 0) > 35) break; // 要等太久：直接換模型
        if (attempt < 2) await sleep(wait * 1000);
      }
    }
  }
  if (o.search && last?.kind === "search_unavailable") throw last;
  throw last ?? new GeminiError("bad_request", "沒有可用的模型");
}

// ---------- 常用包裝 ----------

/** 純文字生成（不連網、不用工具）；回傳文字與 llm_log.id */
export async function generateText(prompt: string, purpose: string, code: string | null, temperature = 0.2): Promise<{ text: string; logId: number }> {
  const r = await callGemini({
    body: { contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature } },
    purpose,
    code,
    promptForLog: prompt,
    light: true,
  });
  return { text: r.text, logId: r.logId };
}

export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Gemini 沒有回傳 JSON");
  return JSON.parse(body.slice(start, end + 1));
}

/**
 * 上網查資料並要求回傳 JSON。
 * 先用 Gemini 內建 Google 搜尋；不能用時改成「免費新聞搜尋 query → 把結果交給 Gemini 整理」。
 */
export async function groundedJson<T>(
  prompt: string,
  purpose: string,
  code: string | null,
  query: string,
): Promise<{ json: T; links: WebLink[]; logId: number; via: "google" | "news" }> {
  try {
    const r = await callGemini({
      body: { contents: [{ role: "user", parts: [{ text: prompt }] }], tools: [{ google_search: {} }], generationConfig: { temperature: 0 } },
      purpose,
      code,
      promptForLog: prompt,
      search: true,
      light: true,
    });
    const json = extractJson(r.text) as T;
    getDb().prepare(`UPDATE llm_log SET parsed_json = ? WHERE id = ?`).run(JSON.stringify(json), r.logId);
    return { json, links: r.links, logId: r.logId, via: "google" };
  } catch (err) {
    if (!(err instanceof GeminiError) || err.kind !== "search_unavailable") throw err;
  }
  const { searchWeb, resultsForPrompt } = await import("./freeSearch");
  const found = await searchWeb(query, { read: 2 });
  const p2 = `${prompt.replace(/請用 Google 搜尋/g, "請根據下面的搜尋結果")}

以下是用新聞搜尋「${query}」找到的資料（今天是 ${new Date().toISOString().slice(0, 10)}）。只能根據這些資料回答，資料裡沒有就填 null：
${resultsForPrompt(found)}`;
  const r = await callGemini({
    body: { contents: [{ role: "user", parts: [{ text: p2 }] }], generationConfig: { temperature: 0 } },
    purpose: `${purpose}_news`,
    code,
    promptForLog: p2,
    light: true,
  });
  const json = extractJson(r.text) as T;
  const links = found.items.slice(0, 8).map((x) => ({ title: x.title, uri: x.link }));
  getDb().prepare(`UPDATE llm_log SET parsed_json = ?, sources = ? WHERE id = ?`).run(JSON.stringify(json), JSON.stringify(links), r.logId);
  return { json, links, logId: r.logId, via: "news" };
}
