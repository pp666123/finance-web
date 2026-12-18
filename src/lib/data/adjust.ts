/**
 * 還原股價（adj_close）：把股票分割、減資、合併等造成的價格跳動抹掉，讓報酬計算正確。
 *
 * 台股每天漲跌幅限制 ±10%，所以前後兩個交易日的收盤若相差超過 ±10.5%，
 * 一定是除權、分割、減資等「參考價被調整」造成的，不是真的漲跌。
 * 遇到這種跳動，就把之前的價格乘上同一個比例，讓那一天的報酬變成 0。
 * （除息造成的小幅下跌不在 ±10% 之外，目前不還原。）
 * 新上市前 5 個交易日沒有漲跌幅限制，不判斷。
 *
 * 價格有更新（爬蟲寫入）時會標記需要重算，下次有人讀報酬資料前自動重算一次。
 */
import { getDb } from "@/lib/data/db";

const UP = 1.105;
const DOWN = 0.895;

export function markAdjustDirty() {
  getDb()
    .prepare(`INSERT INTO app_meta (key, value) VALUES ('adj_dirty', '1') ON CONFLICT(key) DO UPDATE SET value = '1'`)
    .run();
}

/** 需要時重算全部 adj_close（約幾秒）；回傳偵測到的調整次數，沒重算回傳 null */
export function ensureAdjusted(): number | null {
  const db = getDb();
  const flag = db.prepare(`SELECT value FROM app_meta WHERE key = 'adj_dirty'`).get() as { value: string } | undefined;
  if (flag && flag.value === "0") return null;
  const rows = db
    .prepare(`SELECT code, date, close FROM daily_quote WHERE close IS NOT NULL ORDER BY code, date`)
    .all() as { code: string; date: string; close: number }[];
  const upd = db.prepare(`UPDATE daily_quote SET adj_close = ? WHERE code = ? AND date = ?`);
  let events = 0;
  db.transaction(() => {
    for (let i = 0; i < rows.length; ) {
      let j = i;
      while (j < rows.length && rows[j].code === rows[i].code) j++;
      // 由新到舊：遇到跳動就把更早的價格乘上比例
      let f = 1;
      for (let k = j - 1; k >= i; k--) {
        const r = rows[k];
        upd.run(Math.round(r.close * f * 10000) / 10000, r.code, r.date);
        if (k > i && k - i >= 5) {
          const ratio = r.close / rows[k - 1].close;
          if (rows[k - 1].close > 0 && (ratio > UP || ratio < DOWN)) {
            f *= ratio;
            events++;
          }
        }
      }
      i = j;
    }
    db.prepare(`INSERT INTO app_meta (key, value) VALUES ('adj_dirty', '0') ON CONFLICT(key) DO UPDATE SET value = '0'`).run();
    db.prepare(`INSERT INTO app_meta (key, value) VALUES ('adj_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(String(Date.now()));
  })();
  return events;
}

/** 還原股價最後一次重算的時間，給各種快取當版本的一部分 */
export function adjustVersion(): string {
  const r = getDb().prepare(`SELECT value FROM app_meta WHERE key = 'adj_at'`).get() as { value: string } | undefined;
  return r?.value ?? "0";
}
