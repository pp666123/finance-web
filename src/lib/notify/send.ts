/**
 * LINE 推播：把還沒推播的訊號（買點、賣點、落底）和新出現的財報警示，合併成一則訊息送出。
 * 一天最多推播一兩則（多檔合併），免費方案的額度綽綽有餘。
 */
import { getDb } from "@/lib/data/db";
import { getAlertBoard } from "@/lib/signals/financeAlerts";
import { sendLine } from "./line";
import { getNotifyTypes, holdingCodes, lineConfigured } from "./settings";
import { pendingSignals, scanSignals, type SignalRow } from "./signals";

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const head = (a: SignalRow) => `${a.code} ${a.name ?? ""}${a.close != null ? ` ${a.close}` : ""}`;

export function buildMessage(rows: SignalRow[]): string[] {
  const parts: string[] = [];
  const buys = rows.filter((r) => r.kind === "buy");
  const sells = rows.filter((r) => r.kind === "sell");
  const bottoms = rows.filter((r) => r.kind === "bottom");
  if (buys.length) {
    parts.push("\n【買點】（參考買價＝隔天收盤）");
    for (const a of buys) parts.push(`🔺 ${head(a)}\n  ${md(a.signal_date)} ${a.detail ?? ""}`);
  }
  if (sells.length) {
    parts.push("\n【賣點】（參考賣價＝隔天收盤）");
    for (const a of sells) parts.push(`🔻 ${head(a)}\n  ${md(a.signal_date)} ${a.detail ?? ""}`);
  }
  if (bottoms.length) {
    const mine = bottoms.filter((b) => b.in_holdings);
    const others = bottoms
      .filter((b) => !b.in_holdings)
      .sort((x, y) => Number((y.inst_net ?? 0) > 0) - Number((x.inst_net ?? 0) > 0));
    parts.push("\n【落底】跌夠深後 V 形反彈、還沒回到月線");
    for (const b of mine) parts.push(`🟢 ${head(b)}\n  ${md(b.signal_date)} ${b.detail ?? ""}`);
    if (others.length)
      parts.push(
        `全市場：${others
          .slice(0, 20)
          .map((x) => `${x.inst_net != null && x.inst_net > 0 ? "⭐" : ""}${x.code}${x.name ?? ""}`)
          .join("、")}${others.length > 20 ? ` 等 ${others.length} 檔` : ""}（⭐ = 法人回補）`,
      );
  }
  return parts;
}

interface FinanceAlertRow {
  code: string;
  rule: string;
  period: string;
  name: string | null;
  severity: "high" | "mid";
  title: string;
}

/**
 * 自選股財報警示（營收、EPS、利潤率、業外、假說追蹤）中「新出現」的警示／注意。
 * 第一次執行時把既有的警示標記為已處理，避免一開通就收到一大串舊警示。
 */
function pendingFinanceAlerts(): FinanceAlertRow[] {
  const db = getDb();
  getAlertBoard(); // 重新計算並寫入 alert_events
  const base = db.prepare(`SELECT value FROM app_meta WHERE key = 'alert_line_baseline'`).get();
  if (!base) {
    db.prepare(`UPDATE alert_events SET line_at = 'baseline' WHERE line_at IS NULL`).run();
    db.prepare(`INSERT INTO app_meta (key, value) VALUES ('alert_line_baseline', datetime('now','localtime'))`).run();
    return [];
  }
  return db
    .prepare(
      `SELECT e.code, e.rule, e.period, c.name, e.severity, e.title
       FROM alert_events e JOIN holdings h ON h.code = e.code LEFT JOIN companies c ON c.code = e.code
       WHERE e.line_at IS NULL AND e.severity IN ('high', 'mid') AND e.category <> 'chips'
         AND e.first_seen >= datetime('now','localtime','-3 days')
       ORDER BY e.severity = 'high' DESC, e.code`,
    )
    .all() as FinanceAlertRow[];
}

/** 送出所有還沒推播的訊號與財報警示 */
export async function notifyPending(baseUrl = process.env.APP_URL ?? "http://localhost:3000") {
  const db = getDb();
  const finance = getNotifyTypes().finance ? pendingFinanceAlerts() : [];
  const rows = pendingSignals();
  if (!rows.length && !finance.length) return { sent: 0, error: null as string | null };
  if (!lineConfigured()) return { sent: 0, error: "尚未設定 LINE，訊號已記錄在自選股頁" };
  const ids = rows.map((r) => r.id);
  const mark = (sql: string, ...p: unknown[]) =>
    ids.length && db.prepare(`UPDATE chip_alerts SET ${sql} WHERE id IN (${ids.map(() => "?").join(",")})`).run(...p, ...ids);
  try {
    const dates = [...new Set(rows.map((r) => r.signal_date))].sort();
    const title = `📊 台股提醒${dates.length ? `｜${dates.length === 1 ? md(dates[0]) : `${md(dates[0])}～${md(dates.at(-1)!)}`}` : ""}`;
    const parts = [title, ...buildMessage(rows)];
    if (finance.length)
      parts.push(
        `\n⚠️ 財報警示（新出現 ${finance.length} 則）`,
        ...finance.map((a) => `${a.severity === "high" ? "🔴" : "🟠"} ${a.code} ${a.name ?? ""}｜${a.title}（${a.period}）`),
      );
    parts.push(`\n${baseUrl}/watchlist`);
    await sendLine(parts.join("\n"));
    mark(`notified_at = datetime('now','localtime'), notify_error = NULL`);
    const up = db.prepare(`UPDATE alert_events SET line_at = datetime('now','localtime') WHERE code = ? AND rule = ? AND period = ?`);
    db.transaction(() => finance.forEach((a) => up.run(a.code, a.rule, a.period)))();
    return { sent: rows.length + finance.length, error: null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    mark(`notify_error = ?`, msg);
    return { sent: 0, error: msg };
  }
}

/**
 * 加入自選股、改了策略、打開自選股頁時呼叫：背景掃描（只看自選股）並推播，同一訊號只推一次。
 * 不 await、不丟錯，避免拖慢頁面。全市場落底交給每日排程。
 */
export function notifyInBackground(only?: string[], baseUrl?: string) {
  setTimeout(async () => {
    try {
      scanSignals(only?.length ? only : holdingCodes());
      if (lineConfigured()) await notifyPending(baseUrl);
    } catch (err) {
      console.error("[LINE 通知]", err);
    }
  }, 0);
}
