/**
 * 用 Gemini 更新本益比筆記：上網查最新的預估 EPS 與目標價，以目前版本為底改寫，存成新版本。
 * Gemini 的輸出先檢查再存：格式不對就不存；查不到的 EPS 沿用上一版；多出來的操作價位會標示需要核對。
 */
import { groundedJson } from "@/lib/ai/gemini";
import { getPeState, getTtmEps, listPeVersions, type PeLadder, type PeNote, type PeScenario, type PeVersion, savePeVersion } from "@/lib/data/peNotes";
import { getLatestQuote, getQuarterly, getRevenue } from "@/lib/data/queries";

type Raw = {
  scenarios?: { label?: unknown; eps?: unknown; status?: unknown; note?: unknown; source?: unknown; source_date?: unknown }[];
  ladder?: {
    label?: unknown;
    intro?: unknown;
    levels?: { pe?: unknown; zone?: unknown; anchor?: unknown }[];
    watch?: { from?: unknown; to?: unknown; label?: unknown; target?: unknown } | null;
  } | null;
};

const str = (v: unknown) => (typeof v === "string" && v.trim() && v.trim() !== "null" ? v.trim() : "");
const num = (v: unknown) => {
  if (v == null || v === "" || typeof v === "boolean" || Array.isArray(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) && Math.abs(n) < 10000 ? n : null;
};
const TTM_LABEL = "近四季實際（TTM）";

function parseEps(v: unknown): PeScenario["eps"] | null {
  if (v === "ttm") return "ttm";
  if (Array.isArray(v)) {
    const [a, b] = v.map(num);
    if (v.length !== 2 || a == null || b == null) return null;
    return a === b ? a : a < b ? [a, b] : [b, a];
  }
  return num(v);
}

/** 文字裡的「數字 元」，例如 65 元、89.8～90.0 元 */
function pricesIn(text: string): number[] {
  return [...text.matchAll(/(\d+(?:\.\d+)?)(?:\s*[～~\-–]\s*(\d+(?:\.\d+)?))?\s*元/g)].flatMap((m) =>
    [m[1], m[2]].filter(Boolean).map(Number),
  );
}

export function buildNote(raw: Raw, prev: PeNote | undefined, today: string): { note: PeNote; warnings: string[] } {
  const warnings: string[] = [];
  const scenarios: PeScenario[] = [];
  let hasBase = false;
  for (const s of raw.scenarios ?? []) {
    const label = str(s.label);
    if (!label || scenarios.some((x) => x.label === label)) continue;
    let eps = parseEps(s.eps);
    const old = prev?.scenarios.find((x) => x.label === label);
    const kept = eps == null && old != null;
    if (kept) {
      eps = old.eps;
      warnings.push(`「${label}」這次查不到預估 EPS，沿用上一版的數字`);
    }
    if (eps == null) continue;
    if (eps === "ttm" && scenarios.some((x) => x.eps === "ttm")) continue;
    let status: PeScenario["status"] = s.status === "base" || s.status === "outdated" ? s.status : undefined;
    if (status === "base") {
      if (hasBase || typeof eps !== "number") status = undefined;
      else hasBase = true;
    }
    const source = kept ? old.source : str(s.source);
    const source_date = kept ? old.source_date : str(s.source_date);
    if (!kept && typeof eps === "number" && status !== "outdated" && !source) warnings.push(`「${label}」沒有附來源`);
    scenarios.push({
      label,
      eps,
      ...(status ? { status } : {}),
      note: str(s.note),
      ...(source ? { source } : {}),
      ...(source_date ? { source_date } : {}),
    });
  }
  if (!scenarios.some((s) => s.eps !== "ttm")) throw new Error("Gemini 沒有查到可用的預估 EPS，這次沒有存成新版本");
  if (!scenarios.some((s) => s.eps === "ttm"))
    scenarios.unshift(prev?.scenarios.find((s) => s.eps === "ttm") ?? { label: TTM_LABEL, eps: "ttm", note: "" });

  // 位階表一律用「目前基準」的 EPS，避免兩張表對不起來
  const base = scenarios.find((s) => s.status === "base");
  let ladder: PeLadder | undefined;
  if (base && typeof base.eps === "number" && base.eps > 0) {
    const seen = new Set<number>();
    const levels = (raw.ladder?.levels ?? [])
      .map((l) => ({ pe: num(l.pe), zone: str(l.zone), anchor: str(l.anchor) }))
      .filter((l): l is PeLadder["levels"][number] => l.pe != null && l.pe > 0 && l.pe <= 300 && !!l.zone && !seen.has(l.pe) && !!seen.add(l.pe))
      .sort((a, b) => a.pe - b.pe);
    if (levels.length) {
      const w = raw.ladder?.watch;
      const from = num(w?.from);
      const to = num(w?.to);
      ladder = {
        label: str(raw.ladder?.label) || base.label,
        eps: base.eps,
        ...(str(raw.ladder?.intro) ? { intro: str(raw.ladder?.intro) } : {}),
        levels,
        ...(from != null && to != null && from > 0 && from < to && str(w?.label) && str(w?.target)
          ? { watch: { from, to, label: str(w?.label), target: str(w?.target) } }
          : {}),
      };
      // 操作錨點是自己的點位：出現上一版沒有的價位就提醒核對
      const known = new Set((prev?.ladder?.levels ?? []).flatMap((l) => pricesIn(`${l.zone} ${l.anchor}`)));
      const fresh = [...new Set(levels.flatMap((l) => pricesIn(l.anchor)))].filter((p) => !known.has(p));
      if (fresh.length) warnings.push(`操作錨點出現上一版沒有的價位：${fresh.join("、")} 元，請自行核對`);
      const now = new Set(levels.flatMap((l) => pricesIn(`${l.zone} ${l.anchor}`)));
      const lost = [...known].filter((p) => !now.has(p));
      if (lost.length) warnings.push(`上一版的價位這次沒有列出：${lost.join("、")} 元`);
    }
  }
  if (prev?.ladder && !ladder) warnings.push("這一版沒有位階對照表（沒有可用的基準 EPS 或位階）");
  return { note: { updated: today, scenarios, ...(ladder ? { ladder } : {}) }, warnings };
}

const running = ((globalThis as { __peUpdating?: Set<string> }).__peUpdating ??= new Set());

export async function updatePeNote(code: string, name: string): Promise<PeVersion[]> {
  if (running.has(code)) throw new Error("這檔正在更新中，請等它完成");
  running.add(code);
  try {
    const prev = getPeState(code).versions[0]?.note;
    const now = new Date();
    const y = now.getFullYear();
    const today = `${y}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const quote = getLatestQuote(code);
    const ttm = getTtmEps(code);
    const quarters = getQuarterly(code).slice(-8);
    const rev = getRevenue(code).at(-1);

    const prompt = `你是台股研究助理，負責更新「${code} ${name}」的本益比筆記。今天是 ${today}。
請用 Google 搜尋查詢這家公司最新的法人／分析師預估 EPS（${y}、${y + 1} 年，若有更遠年度也可）、目標價與採用的本益比倍數、每股淨值，以及影響獲利的重要事件。

【資料庫的實際數字（以這些為準，不要改）】
- 收盤價：${quote?.close ?? "無"} 元（${quote?.date ?? "無日期"}）
- 近四季 EPS 合計：${ttm ?? "不足四季"} 元
- 單季 EPS：${quarters.map((q) => `${q.label} ${q.eps ?? "無"}`).join("、") || "無"}
- 最新月營收：${rev ? `${rev.year}/${rev.month} 年增 ${rev.yoy ?? "無"}%，今年累計年增 ${rev.cum_yoy ?? "無"}%` : "無"}

【目前版本】
${prev ? JSON.stringify(prev) : "（還沒有，請建立第一版）"}

請以目前版本為底，輸出更新後的完整筆記。規則：
- 預估 EPS 只能用查到的數字，並填來源與日期；查不到就填 null，絕對不要自己推算或編造。
- 同一個評估基準沿用完全相同的 label，直接更新數字；不要把上一版的數字另外列成過時的一列（舊版本已經另外保存）。
- eps 可以是數字、[低, 高] 區間，或字串 "ttm"（近四季實際，固定保留一列）。
- status：目前最該採用的預估填 "base"（只能一列，而且 eps 必須是單一數字）；已被推翻的共識填 "outdated"；其他填 null。
- note 用一句話說明這個 EPS 的依據與估值解讀，不要寫自己算的本益比（網頁會用最新收盤價計算）。
- ladder 是用 base 的 EPS 換算的本益比位階，由低到高 4～6 個。對應股價 = pe × base 的 EPS。
- anchor 是使用者自己的操作點位（庫藏股區間、帳本買賣點、淨值等）。${
      prev?.ladder
        ? "只能搬用目前版本裡已有的點位，價位不可更改、不可新增；EPS 改變後，把每個點位放到對應股價最接近的那一階，倍數可以調整。沒有對應點位的階層，anchor 填空字串。"
        : "目前沒有，全部填空字串。"
    }
- watch 是「目前價位在兩階之間」時的說明，沒有適合的就填 null。
- 繁體中文，語氣中性，不要給買賣建議。

只回傳 JSON，不要其他文字，格式：
{"scenarios":[{"label":"...","eps":"ttm" 或 數字 或 [低,高] 或 null,"status":"base" 或 "outdated" 或 null,"note":"...","source":"來源名稱或 null","source_date":"YYYY-MM-DD 或 null"}],"ladder":{"label":"例如 ${y + 1}F","intro":"一句話或 null","levels":[{"pe":數字,"zone":"位階定義","anchor":"操作錨點或空字串"}],"watch":{"from":數字,"to":數字,"label":"...","target":"..."} 或 null}}`;

    const { json, links, logId } = await groundedJson<Raw>(prompt, "pe_note", code, `${code} ${name} 預估 EPS 目標價`);
    const { note, warnings } = buildNote(json, prev, today);
    if (!links.length) warnings.push("Gemini 沒有提供來源連結，請謹慎參考");
    savePeVersion(code, "gemini", note, { links, warnings, llmLogId: logId });
    return listPeVersions(code);
  } finally {
    running.delete(code);
  }
}
