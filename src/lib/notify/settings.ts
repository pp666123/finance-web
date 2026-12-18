/**
 * 通知設定（存在 app_meta）
 *
 *   通知對象：自選股。每一檔自選股都會用「這檔自己選的買點／賣點規則」檢查，不需要另外訂閱。
 *   通知種類：買點、賣點、落底、財報警示，可以各自開關。
 *   落底範圍：只看自選股，或全市場（全市場只列名稱）。
 */
import { getDb } from "@/lib/data/db";

export type SignalKind = "buy" | "sell" | "bottom";
export type NotifyKind = SignalKind | "finance";
export type NotifyTypes = Record<NotifyKind, boolean>;
export type BottomScope = "holdings" | "all";

export const KIND_LABEL: Record<NotifyKind, string> = { buy: "買點", sell: "賣點", bottom: "落底", finance: "財報警示" };

const get = (key: string) => (getDb().prepare(`SELECT value FROM app_meta WHERE key = ?`).get(key) as { value: string } | undefined)?.value;
const set = (key: string, value: string) =>
  getDb().prepare(`INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value);

export function getNotifyTypes(): NotifyTypes {
  const def: NotifyTypes = { buy: true, sell: true, bottom: get("bottom_notify") !== "off", finance: true };
  try {
    return { ...def, ...(JSON.parse(get("notify_types") ?? "{}") as Partial<NotifyTypes>) };
  } catch {
    return def;
  }
}

export function setNotifyType(kind: NotifyKind, on: boolean) {
  set("notify_types", JSON.stringify({ ...getNotifyTypes(), [kind]: on }));
}

/** 沿用舊的 chip_notify_scope 設定 */
export function getBottomScope(): BottomScope {
  return get("chip_notify_scope") === "all" ? "all" : "holdings";
}

export function setBottomScope(scope: BottomScope) {
  set("chip_notify_scope", scope);
}

export function lineConfigured() {
  return !!(process.env.LINE_CHANNEL_ACCESS_TOKEN && process.env.LINE_USER_ID);
}

export function holdingCodes(): string[] {
  return (getDb().prepare(`SELECT code FROM holdings ORDER BY added_at, code`).all() as { code: string }[]).map((r) => r.code);
}
