/**
 * 可追蹤的假說
 *
 * 1. 萃取：AI 回答裡「用來解釋股價／獲利變化的原因」→ 轉成「指標 + 不利方向 + 基準值」
 *    例：「10/15 大跌是因為美國 9 月 CPI 年增 3.7% 高於預期」
 *        → 指標 美國 CPI 年增率、基準 3.7%（2026-09）、往上不利、建立時股價
 * 2. 更新：公司指標（月營收、毛利率、EPS、法人）從資料庫算；外部指標（CPI、殖利率…）由 Gemini 上網查
 * 3. 驗證：指標有新一期數值後，看公布後股價相對 0050 的反應
 *    - 指標改善 + 股價明顯贏大盤 → 成立
 *    - 指標改善 + 股價沒反彈     → 有問題（原本的解釋可能不完整，還有其他利空）
 *    - 指標惡化 + 股價續弱       → 成立（利空延續）
 *    - 指標惡化 + 股價反而上漲   → 影響減弱（市場可能已不在意）
 */
import { getDb } from "@/lib/data/db";
import { generateText, extractJson, friendlyError, GeminiError, groundedJson } from "@/lib/ai/gemini";
import { getCompany, getLatestQuote, getMomentum, getQuarterly, getRevenue } from "@/lib/data/queries";

export type ThesisStatus = "watching" | "pending" | "holds" | "broken" | "weakened" | "closed";

export const STATUS_TEXT: Record<ThesisStatus, string> = {
  watching: "追蹤中",
  pending: "等待股價反應",
  holds: "假說成立",
  broken: "有問題",
  weakened: "影響減弱",
  closed: "已停止",
};

export interface Thesis {
  id: number;
  code: string;
  chat_id: number | null;
  statement: string;
  driver: string;
  indicator_key: string;
  kind: "macro" | "stock";
  adverse_direction: "up" | "down";
  unit: string | null;
  baseline_value: number | null;
  baseline_period: string | null;
  baseline_date: string;
  baseline_price: number | null;
  next_release: string | null;
  expect_text: string | null;
  status: ThesisStatus;
  last_value: number | null;
  last_period: string | null;
  last_check: string | null;
  verdict: string | null;
  created_at: string;
  updated_at: string;
  links?: { title: string; uri: string }[];
}

/** 公司指標：可直接由資料庫計算 */
const STOCK_KEYS: Record<string, { name: string; unit: string }> = {
  monthly_revenue_yoy: { name: "月營收年增率", unit: "%" },
  gross_margin_q: { name: "單季毛利率", unit: "%" },
  eps_q: { name: "單季 EPS", unit: "元" },
  foreign_net_5d: { name: "外資近 5 日買賣超", unit: "張" },
  trust_net_5d: { name: "投信近 5 日買賣超", unit: "張" },
};

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const pad = (n: number) => String(n).padStart(2, "0");
const fmt = (v: number | null | undefined, unit?: string | null) =>
  v == null ? "—" : unit === "張" ? `${Math.round(v).toLocaleString()} 張` : `${Math.round(v * 100) / 100}${unit ?? ""}`;
const pct = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;

// ---------- 查詢 ----------

export function listTheses(code: string, includeClosed = false): Thesis[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM theses WHERE code = ? ${includeClosed ? "" : "AND status <> 'closed'"}
       ORDER BY CASE status WHEN 'broken' THEN 0 WHEN 'pending' THEN 1 WHEN 'weakened' THEN 2 WHEN 'watching' THEN 3 ELSE 4 END, id DESC`,
    )
    .all(code) as Thesis[];
  const linkStmt = getDb().prepare(
    `SELECT links FROM indicator_obs WHERE indicator_key = ? AND code = ? ORDER BY fetched_at DESC LIMIT 1`,
  );
  return rows.map((t) => {
    const r = linkStmt.get(t.indicator_key, t.kind === "stock" ? t.code : "") as { links: string | null } | undefined;
    return { ...t, links: r?.links ? (JSON.parse(r.links) as Thesis["links"]) : [] };
  });
}

/** 有問題或影響減弱的假說（給警示頁） */
export function flaggedTheses(code: string): Thesis[] {
  return getDb()
    .prepare(`SELECT * FROM theses WHERE code = ? AND status IN ('broken', 'weakened') ORDER BY id`)
    .all(code) as Thesis[];
}

export function closeThesis(id: number) {
  getDb().prepare(`UPDATE theses SET status = 'closed', updated_at = datetime('now','localtime') WHERE id = ?`).run(id);
}

// ---------- 1. 萃取 ----------

interface Extracted {
  statement: string;
  driver: string;
  indicator_key: string;
  kind: "macro" | "stock";
  adverse_direction: "up" | "down";
  baseline_value: number | null;
  baseline_period: string | null;
  unit: string | null;
  next_release: string | null;
  expect: string | null;
}

export async function extractTheses(code: string, chatId: number): Promise<Thesis[]> {
  const db = getDb();
  const chat = db.prepare(`SELECT question, answer, code FROM agent_chat WHERE id = ? AND status = 'ok'`).get(chatId) as
    | { question: string; answer: string | null; code: string | null }
    | undefined;
  if (!chat?.answer || chat.code !== code) return listTheses(code);
  const c = getCompany(code);

  const prompt = `你是投資研究助理。以下是使用者對「${code} ${c?.name ?? ""}」的提問與 AI 的回答。今天是 ${today()}。

問：${chat.question}
答：${chat.answer}

請找出回答中「用來解釋股價或獲利變化的具體原因」，轉成可以用數字持續追蹤的假說。
- 只挑能用單一數字追蹤的原因，例如：美國 CPI 年增率、美國 10 年期公債殖利率、費城半導體指數、新台幣兌美元匯率、聯準會利率，或這家公司的月營收年增率、毛利率、外資買賣超。
- 不要用台股加權指數、0050 或「大盤」本身當指標（它們是用來比較的基準）；要追的是造成下跌／上漲的原因。
- 回答只是描述現況、沒有歸因到具體原因時，回傳空陣列。最多 3 個。
- 公司內部指標請用這些 indicator_key：monthly_revenue_yoy（月營收年增率 %）、gross_margin_q（單季毛利率 %）、eps_q（單季 EPS 元）、foreign_net_5d（外資近 5 日買賣超 張）、trust_net_5d（投信近 5 日買賣超 張），kind 填 stock。
- 外部指標 kind 填 macro，indicator_key 用穩定的英文小寫底線命名（例：us_cpi_yoy、us_10y_yield、sox_index、usd_twd）。
- baseline_value 用回答裡提到的數值；回答沒提到就填 null。
- next_release 填這個指標下一次公布的日期（知道才填，不知道填 null）。

只回傳 JSON，不要其他文字：
{"theses":[{"statement":"引用回答中的原因（一句話）","driver":"指標中文名稱","indicator_key":"...","kind":"macro 或 stock","adverse_direction":"up 或 down（指標往哪個方向對股價不利）","baseline_value":數字或 null,"baseline_period":"例 2026-09","unit":"例 %","next_release":"YYYY-MM-DD 或 null","expect":"如果利空解除，預期股價會怎樣（一句話）"}]}`;

  const { text } = await generateText(prompt, "thesis_extract", code, 0);
  let list: Extracted[] = [];
  try {
    list = ((extractJson(text) as { theses?: Extracted[] }).theses ?? []).slice(0, 3);
  } catch {
    return listTheses(code);
  }

  const price = getLatestQuote(code)?.close ?? null;
  const exists = db.prepare(`SELECT id FROM theses WHERE code = ? AND indicator_key = ? AND status <> 'closed'`);
  const ins = db.prepare(
    `INSERT INTO theses (code, chat_id, statement, driver, indicator_key, kind, adverse_direction, unit,
       baseline_value, baseline_period, baseline_date, baseline_price, next_release, expect_text)
     VALUES (@code, @chat_id, @statement, @driver, @indicator_key, @kind, @adverse_direction, @unit,
       @baseline_value, @baseline_period, @baseline_date, @baseline_price, @next_release, @expect_text)`,
  );
  for (const x of list) {
    const key = String(x.indicator_key ?? "").trim().toLowerCase().replace(/[^a-z0-9_]/g, "_");
    if (!key || !x.driver || !["up", "down"].includes(x.adverse_direction)) continue;
    if (/taiex|twse|tw_?index|0050/.test(key) || /加權|大盤|0050/.test(x.driver)) continue; // 大盤是比較基準，不當原因
    if (exists.get(code, key)) continue; // 同一指標已在追蹤
    const kind = STOCK_KEYS[key] ? "stock" : "macro";
    let baseline = typeof x.baseline_value === "number" ? x.baseline_value : null;
    let period = x.baseline_period ?? null;
    // 公司指標的基準值以資料庫為準
    if (kind === "stock") {
      const obs = stockObservation(code, key);
      if (obs) {
        baseline = obs.value;
        period = obs.period;
      }
    }
    ins.run({
      code,
      chat_id: chatId,
      statement: x.statement || x.driver,
      driver: kind === "stock" ? STOCK_KEYS[key].name : x.driver,
      indicator_key: key,
      kind,
      adverse_direction: x.adverse_direction,
      unit: kind === "stock" ? STOCK_KEYS[key].unit : (x.unit ?? null),
      baseline_value: baseline,
      baseline_period: period,
      baseline_date: today(),
      baseline_price: price,
      next_release: /^\d{4}-\d{2}-\d{2}$/.test(x.next_release ?? "") ? x.next_release : null,
      expect_text: x.expect ?? null,
    });
  }
  return listTheses(code);
}

// ---------- 2. 更新指標 ----------

interface Obs {
  value: number | null;
  period: string;
  release_date: string | null;
}

/** 公司指標：直接由資料庫計算最新值 */
function stockObservation(code: string, key: string): Obs | null {
  if (key === "monthly_revenue_yoy") {
    const r = getRevenue(code).at(-1);
    if (!r) return null;
    const ny = r.month === 12 ? r.year + 1 : r.year;
    const nm = r.month === 12 ? 1 : r.month + 1;
    return { value: r.yoy, period: `${r.year}-${pad(r.month)}`, release_date: `${ny}-${pad(nm)}-10` };
  }
  if (key === "gross_margin_q" || key === "eps_q") {
    const q = getQuarterly(code).filter((x) => x.eps != null).at(-1);
    if (!q) return null;
    const rel = q.quarter === 1 ? `${q.year}-05-15` : q.quarter === 2 ? `${q.year}-08-14` : q.quarter === 3 ? `${q.year}-11-14` : `${q.year + 1}-03-31`;
    return { value: key === "eps_q" ? q.eps : q.gross_margin, period: q.label, release_date: rel };
  }
  if (key === "foreign_net_5d" || key === "trust_net_5d") {
    const m = getMomentum(code);
    const d = getDb().prepare(`SELECT MAX(date) d FROM institutional WHERE code = ?`).get(code) as { d: string | null };
    if (!d.d) return null;
    return { value: key === "foreign_net_5d" ? m.foreign5 : m.trust5, period: d.d, release_date: d.d };
  }
  return null;
}

async function webObservation(t: Thesis): Promise<Obs & { links: { title: string; uri: string }[]; logId: number; next: string | null }> {
  const prompt = `請用 Google 搜尋查詢「${t.driver}」最新一期已公布的數值（今天是 ${today()}）。
${t.baseline_period ? `參考：先前記錄的是 ${t.baseline_period} 的 ${fmt(t.baseline_value, t.unit)}。` : ""}
只回傳 JSON，不要其他文字：
{"value":數字,"unit":"${t.unit ?? ""}","period":"數值對應期間，格式同 ${t.baseline_period ?? "YYYY-MM"}","release_date":"公布日 YYYY-MM-DD","next_release":"下一次公布日 YYYY-MM-DD 或 null"}
找不到可靠數字時 value 填 null，不要推測。`;
  const { json, links, logId } = await groundedJson<{
    value: number | null;
    period: string;
    release_date: string | null;
    next_release: string | null;
  }>(prompt, "thesis_indicator", t.code, t.driver);
  const v = typeof json.value === "number" ? json.value : json.value == null ? null : Number(json.value);
  return {
    value: Number.isFinite(v as number) ? (v as number) : null,
    period: String(json.period ?? "").trim() || today(),
    release_date: /^\d{4}-\d{2}-\d{2}$/.test(json.release_date ?? "") ? json.release_date : null,
    next: /^\d{4}-\d{2}-\d{2}$/.test(json.next_release ?? "") ? json.next_release : null,
    links,
    logId,
  };
}

function saveObs(t: Thesis, o: Obs, source: "db" | "web", links: unknown[] = [], logId: number | null = null) {
  getDb()
    .prepare(
      `INSERT INTO indicator_obs (indicator_key, code, name, value, unit, period, release_date, source, links, llm_log_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(indicator_key, code, period) DO UPDATE SET value = excluded.value, release_date = excluded.release_date,
         links = excluded.links, llm_log_id = excluded.llm_log_id, fetched_at = datetime('now','localtime')`,
    )
    .run(t.indicator_key, t.kind === "stock" ? t.code : "", t.driver, o.value, t.unit, o.period, o.release_date, source, JSON.stringify(links), logId);
}

// ---------- 3. 驗證 ----------

/** start 日（含）之前最後一個收盤價，與之後 n 個交易日內最新收盤 */
function reaction(code: string, start: string, maxDays = 5) {
  const rows = getDb()
    .prepare(`SELECT date, close FROM daily_quote WHERE code = ? AND close IS NOT NULL AND date >= date(?, '-10 days') ORDER BY date`)
    .all(code, start) as { date: string; close: number }[];
  const base = [...rows].reverse().find((r) => r.date <= start);
  if (!base) return null;
  const after = rows.filter((r) => r.date > base.date).slice(0, maxDays);
  const end = after.at(-1);
  return { base, end: end ?? base, days: after.length, ret: end ? (end.close / base.close - 1) * 100 : 0 };
}

function evaluate(t: Thesis, o: Obs): { status: ThesisStatus; verdict: string; check?: Record<string, unknown> } {
  const nextText = t.next_release ? `（下次公布預計 ${t.next_release}）` : "";
  if (o.value == null) return { status: t.status, verdict: `查不到「${t.driver}」的最新數值${nextText}` };
  if (t.baseline_value == null) return { status: "watching", verdict: `已記錄基準值 ${fmt(o.value, t.unit)}（${o.period}）` };
  if (o.period === t.baseline_period) {
    return { status: "watching", verdict: `${t.driver}仍是 ${o.period} 的 ${fmt(o.value, t.unit)}，等待下一期公布${nextText}` };
  }
  const change = o.value - t.baseline_value;
  const scale = Math.max(Math.abs(t.baseline_value), 1e-9);
  if (Math.abs(change) / scale < 0.005) {
    return {
      status: "watching",
      verdict: `${t.driver}持平（${t.baseline_period} ${fmt(t.baseline_value, t.unit)} → ${o.period} ${fmt(o.value, t.unit)}），繼續觀察`,
      check: { change, verdict: "flat" },
    };
  }
  const relief = t.adverse_direction === "up" ? change < 0 : change > 0;
  const move = `${t.baseline_period} ${fmt(t.baseline_value, t.unit)} → ${o.period} ${fmt(o.value, t.unit)}`;
  const start = o.release_date ?? today();
  const r = reaction(t.code, start);
  const m = reaction("0050", start);
  if (!r || r.days < 2) {
    return {
      status: "pending",
      verdict: `${t.driver}已${relief ? "改善" : "惡化"}（${move}），公布後只過了 ${r?.days ?? 0} 個交易日，等待股價反應`,
      check: { change, verdict: "pending", trading_days: r?.days ?? 0 },
    };
  }
  const excess = r.ret - (m?.ret ?? 0);
  const react = `公布後 ${r.days} 個交易日股價 ${pct(r.ret)}，同期 0050 ${m ? pct(m.ret) : "—"}（相對大盤 ${pct(excess)}）`;
  const check = { change, stock_return: r.ret, market_return: m?.ret ?? null, trading_days: r.days };
  if (relief) {
    return excess >= 1
      ? { status: "holds", verdict: `假說成立：${t.driver}改善（${move}），${react}，符合原本的解釋。`, check: { ...check, verdict: "holds" } }
      : {
          status: "broken",
          verdict: `有問題：${t.driver}已改善（${move}），但${react}，沒有如預期反彈。原本的解釋可能不完整，可能還有其他利空。`,
          check: { ...check, verdict: "broken" },
        };
  }
  return excess <= 0
    ? { status: "holds", verdict: `利空延續：${t.driver}再惡化（${move}），${react}，與原本的解釋一致。`, check: { ...check, verdict: "holds" } }
    : excess > 1
      ? {
          status: "weakened",
          verdict: `影響減弱：${t.driver}再惡化（${move}），但${react}，市場可能已不在意這個因素。`,
          check: { ...check, verdict: "weakened" },
        }
      : { status: "watching", verdict: `${t.driver}再惡化（${move}），${react}，反應不明顯，繼續觀察。`, check: { ...check, verdict: "flat" } };
}

/**
 * 更新並驗證某檔（或全部）追蹤中的假說
 * force=false 時，外部指標只在「從沒查過」或「已過下次公布日」才上網查，避免浪費 API 額度
 */
export async function refreshTheses(code?: string, force = false): Promise<{ checked: number; errors: string[] }> {
  const db = getDb();
  const list = (
    code
      ? db.prepare(`SELECT * FROM theses WHERE code = ? AND status <> 'closed'`).all(code)
      : db.prepare(`SELECT * FROM theses WHERE status <> 'closed'`).all()
  ) as Thesis[];
  const errors: string[] = [];
  const webCache = new Map<string, Awaited<ReturnType<typeof webObservation>>>();
  let checked = 0;

  for (const t of list) {
    try {
      let o: Obs | null = null;
      let next = t.next_release;
      if (t.kind === "stock") {
        o = stockObservation(t.code, t.indicator_key);
        if (o) saveObs(t, o, "db");
      } else {
        const waitingNew = !t.last_period || t.last_period === t.baseline_period;
        const staleWeek = !!t.last_check && Date.now() - new Date(t.last_check.replace(" ", "T")).getTime() > 7 * 86400e3;
        const due =
          force || !t.last_check || (waitingNew && (t.next_release ? today() >= t.next_release : staleWeek));
        const stillWaitingReaction = t.status === "pending";
        if (!due && !stillWaitingReaction) continue;
        if (due) {
          let w = webCache.get(t.indicator_key);
          if (!w) {
            w = await webObservation(t);
            webCache.set(t.indicator_key, w);
          }
          o = w;
          next = w.next ?? next;
          saveObs(t, w, "web", w.links, w.logId);
        } else {
          // 只是在等股價反應：用已存的最新觀測值重新驗證，不再上網
          o = (db
            .prepare(`SELECT value, period, release_date FROM indicator_obs WHERE indicator_key = ? AND code = '' ORDER BY fetched_at DESC LIMIT 1`)
            .get(t.indicator_key) as Obs | undefined) ?? null;
        }
      }
      if (!o) continue;
      const ev = evaluate({ ...t, next_release: next }, o);
      db.transaction(() => {
        db.prepare(
          `UPDATE theses SET status = ?, verdict = ?, last_value = ?, last_period = ?, next_release = ?,
             last_check = datetime('now','localtime'), updated_at = datetime('now','localtime') WHERE id = ?`,
        ).run(ev.status, ev.verdict, o!.value, o!.period, next, t.id);
        if (ev.check) {
          db.prepare(
            `INSERT INTO thesis_checks (thesis_id, period, value, change, stock_return, market_return, trading_days, verdict, note)
             VALUES (@thesis_id, @period, @value, @change, @stock_return, @market_return, @trading_days, @verdict, @note)
             ON CONFLICT(thesis_id, period) DO UPDATE SET value = excluded.value, change = excluded.change,
               stock_return = excluded.stock_return, market_return = excluded.market_return,
               trading_days = excluded.trading_days, verdict = excluded.verdict, note = excluded.note,
               created_at = datetime('now','localtime')`,
          ).run({
            thesis_id: t.id,
            period: o!.period,
            value: o!.value,
            change: null,
            stock_return: null,
            market_return: null,
            trading_days: null,
            ...ev.check,
            note: ev.verdict,
          });
        }
      })();
      checked++;
    } catch (err) {
      errors.push(`${t.driver}：${friendlyError(err)}`);
      // 額度用完、金鑰有問題：其他外部指標也一定失敗，不再嘗試
      if (err instanceof GeminiError && ["quota_day", "no_key", "bad_key"].includes(err.kind)) break;
    }
  }
  return { checked, errors };
}
