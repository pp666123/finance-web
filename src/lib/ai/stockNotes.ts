/**
 * 個股 AI 問答統整
 * 每次問答後，把「既有重點 + 新問答」交給 Gemini 合併成新的重點整理：
 *   stock_notes          目前版本（畫面與 AI 個股模式讀這張）
 *   stock_note_versions  每一版都保留，可追溯
 *   agent_chat           原始問答（code 欄位標記是哪一檔）
 */
import { getDb } from "@/lib/data/db";
import { generateText } from "@/lib/ai/gemini";

export interface StockNote {
  code: string;
  summary: string;
  qa_count: number;
  updated_at: string;
}

export interface StockQa {
  id: number;
  question: string;
  answer: string | null;
  created_at: string;
}

export function getStockNote(code: string): StockNote | null {
  return (getDb().prepare(`SELECT code, summary, qa_count, updated_at FROM stock_notes WHERE code = ?`).get(code) as StockNote) ?? null;
}

export function listStockQa(code: string, limit = 30): StockQa[] {
  return getDb()
    .prepare(
      `SELECT id, question, answer, created_at FROM agent_chat
       WHERE code = ? AND status = 'ok' ORDER BY id DESC LIMIT ?`,
    )
    .all(code, limit) as StockQa[];
}

/** 把一則新問答併入該股的重點整理 */
export async function consolidate(code: string, chatId: number): Promise<StockNote> {
  const db = getDb();
  const chat = db
    .prepare(`SELECT id, code, question, answer FROM agent_chat WHERE id = ? AND status = 'ok'`)
    .get(chatId) as { id: number; code: string | null; question: string; answer: string | null } | undefined;
  if (!chat || chat.code !== code || !chat.answer) throw new Error("找不到這則問答，或它不屬於這檔股票");

  const company = db.prepare(`SELECT name, industry FROM companies WHERE code = ?`).get(code) as
    | { name: string; industry: string | null }
    | undefined;
  const prev = getStockNote(code);
  const today = new Date().toISOString().slice(0, 10);

  const prompt = `你是投資研究助理，負責維護「${code} ${company?.name ?? ""}」的研究重點筆記。今天是 ${today}。

【既有重點】
${prev?.summary ?? "（尚無）"}

【新的一則問答】
問：${chat.question}
答：${chat.answer}

請輸出更新後的完整重點筆記，規則：
- 只用既有重點與這則問答裡出現的資訊，不要自行補充或推測。
- 保留仍然有效的重點；新資訊與舊重點衝突時，以新的為準。
- 合併重複的內容，同一主題只留一點。
- 數字要附上資料期間（例如 2026/09 月營收、2026Q2、截至 2026-10-16 收盤）。
- 依主題排序：營收、獲利與利潤率、估值、籌碼、產業與新聞、風險與待觀察。
- 最多 12 點，每點一行，以「- 」開頭，繁體中文，不要標題、不要其他文字。
- 如果這則問答沒有任何值得記錄的新資訊，原樣輸出既有重點。`;

  const { text, logId } = await generateText(prompt, "stock_note", code);
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("- ") || l.startsWith("• ") || l.startsWith("* "))
    .map((l) => `- ${l.replace(/^[-•*]\s+/, "")}`)
    .slice(0, 12);
  if (!lines.length) throw new Error("AI 沒有產生重點整理，請再試一次");
  const summary = lines.join("\n");

  db.transaction(() => {
    db.prepare(
      `INSERT INTO stock_notes (code, summary, qa_count, updated_at) VALUES (?, ?, 1, datetime('now','localtime'))
       ON CONFLICT(code) DO UPDATE SET summary = excluded.summary, qa_count = stock_notes.qa_count + 1,
         updated_at = excluded.updated_at`,
    ).run(code, summary);
    db.prepare(`INSERT INTO stock_note_versions (code, summary, chat_id, llm_log_id) VALUES (?, ?, ?, ?)`).run(code, summary, chatId, logId);
  })();
  return getStockNote(code)!;
}

/** 清除重點整理（保留版本紀錄與原始問答） */
export function clearStockNote(code: string) {
  getDb().prepare(`DELETE FROM stock_notes WHERE code = ?`).run(code);
}
