/**
 * 訊號掃描：每天收盤、法人資料公布後執行（排程 npm run crawl -- signals，或設定頁按「立即掃描」）
 *
 * 只有三種訊號，每種只有一個定義：
 *   買點  — 這檔自己選的買點規則（個股頁 › 買賣策略；沒選過就用這檔的最佳規則）
 *   賣點  — 這檔自己選的賣點規則（可多個，任一個亮燈就算）
 *   落底  — 全部股票同一套公式（lib/signals/bottom）
 * 對象是自選股；落底可以改成全市場。最近 3 個交易日內出現的訊號寫入 chip_alerts（同一訊號只記一次），
 * 之後由 notify/send 推播 LINE。資料表沿用 chip_alerts 這個名字，舊的籌碼背離紀錄（watch / confirmed / drop_*）不再顯示。
 */
import { getDb } from "@/lib/data/db";
import { optimizeBuy, buyRulePoints, type RankedBuy } from "@/lib/signals/buyRules";
import { optimizeSell, sellRulePoints, type RankedRule } from "@/lib/signals/sellRules";
import { scanBottomMarket } from "@/lib/signals/bottom";
import { getPlanOpts, getSellPick } from "@/lib/strategy/stockPlan";
import { getBottomScope, getNotifyTypes, holdingCodes, type SignalKind } from "./settings";

export interface SignalRow {
  id: number;
  code: string;
  name: string | null;
  kind: SignalKind;
  detail: string | null;
  signal_date: string;
  in_holdings: number;
  inst_net: number | null;
  close: number | null;
  notified_at: string | null;
  notify_error: string | null;
}

export const SIGNAL_KINDS: SignalKind[] = ["buy", "sell", "bottom"];
const KINDS_SQL = SIGNAL_KINDS.map((k) => `'${k}'`).join(",");

/** 最近 n 個交易日（以 0050 有收盤的日子為準），由新到舊 */
export function recentTradingDays(n: number): string[] {
  return (
    getDb()
      .prepare(`SELECT date FROM daily_quote WHERE code = '0050' AND close IS NOT NULL ORDER BY date DESC LIMIT ?`)
      .all(n) as { date: string }[]
  ).map((r) => r.date);
}

/** 最新一個「法人資料也已經有了」的交易日 */
export function latestSignalDate(): string | null {
  return (getDb().prepare(`SELECT MAX(date) d FROM institutional`).get() as { d: string | null }).d;
}

// ---------- 這檔用哪些規則 ----------

const firstRule = <T>(xs: (T | null | undefined)[]) => xs.find((x): x is T => !!x) ?? null;

/**
 * 這檔的買點規則與賣點規則：有存過就用存的；沒選過就用這檔的最佳規則。
 * 最佳規則要試上百組參數，所以依「最新收盤日」快取在 app_meta（auto_rules:代號），一天只算一次。
 */
export function planRules(code: string): { buy: RankedBuy | null; sells: RankedRule[] } {
  const db = getDb();
  let buyId = getPlanOpts(code)?.buyId ?? null;
  let sellIds = getSellPick(code);
  if (!buyId || sellIds == null) {
    const ver = (db.prepare(`SELECT MAX(date) d FROM daily_quote WHERE code = ?`).get(code) as { d: string | null }).d ?? "";
    const key = `auto_rules:${code}`;
    let auto: { ver: string; buyId: string | null; sellIds: string[] } | null = null;
    try {
      auto = JSON.parse((db.prepare(`SELECT value FROM app_meta WHERE key = ?`).get(key) as { value: string } | undefined)?.value ?? "null");
    } catch {
      auto = null;
    }
    if (!auto || auto.ver !== ver) {
      const b = optimizeBuy(code);
      const s = optimizeSell(code);
      const best = firstRule([s?.best, ...(s?.others ?? []), ...(s?.thin ?? [])]);
      auto = { ver, buyId: firstRule([b?.best, ...(b?.others ?? []), ...(b?.thin ?? [])])?.rule.id ?? null, sellIds: best ? [best.rule.id] : [] };
      db.prepare(`INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, JSON.stringify(auto));
    }
    buyId ??= auto.buyId;
    sellIds ??= auto.sellIds;
  }
  return {
    buy: buyId ? buyRulePoints(code, buyId) : null,
    sells: sellIds.map((id) => sellRulePoints(code, id)).filter((x): x is RankedRule => !!x),
  };
}

// ---------- 掃描 ----------

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
const f1 = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;

/** only：只掃這幾檔（例如剛加入自選股、剛改了策略） */
export function scanSignals(only?: string[]): { date: string | null; scanned: number; added: number } {
  const db = getDb();
  const types = getNotifyTypes();
  const holdings = new Set(holdingCodes());
  const codes = (only?.length ? only : [...holdings]).filter((c) => holdings.has(c));
  const cutoff = recentTradingDays(3).at(-1) ?? "0000";
  const ins = db.prepare(
    `INSERT OR IGNORE INTO chip_alerts (code, kind, event_date, signal_date, in_holdings, strict, drop_pct, inst_net, confirm_net, close, detail)
     VALUES (@code, @kind, @date, @date, @held, 0, @move, @inst, @extra, @close, @detail)`,
  );
  let added = 0;
  const put = (row: { code: string; kind: SignalKind; date: string; move: number | null; inst: number | null; extra?: number | null; close: number; detail: string }) => {
    added += ins.run({ extra: null, ...row, held: holdings.has(row.code) ? 1 : 0 }).changes;
  };

  if (types.buy || types.sell)
    for (const code of codes) {
      const { buy, sells } = planRules(code);
      if (types.buy && buy)
        for (const p of buy.points)
          if (p.date >= cutoff)
            put({ code, kind: "buy", date: p.date, move: p.move, inst: p.inst, close: p.close, detail: `${buy.rule.short}：${buy.rule.label}` });
      if (types.sell)
        for (const s of sells)
          for (const p of s.points)
            if (p.date >= cutoff)
              put({ code, kind: "sell", date: p.date, move: p.rise, inst: p.inst, close: p.close, detail: `${s.rule.short}：${s.rule.label}` });
    }

  if (types.bottom) {
    // 全市場模式只在每日排程（沒有指定 only）時掃，頁面上的背景掃描只看自選股
    const bottomCodes = only?.length ? codes : getBottomScope() === "all" ? undefined : codes;
    if (!bottomCodes || bottomCodes.length)
      for (const { code, event: e } of scanBottomMarket(3, bottomCodes))
        put({
          code,
          kind: "bottom",
          date: e.date,
          move: e.drawdown,
          inst: e.inst5,
          extra: e.rebound,
          close: e.close,
          detail: `從 ${md(e.lowDate)} 低點 ${e.low} 反彈 ${f1(e.rebound)}（之前從 ${e.high} 跌了 ${f1(e.drawdown)}）${e.instBuy ? "，法人回補" : ""}；20 日線約 ${e.ma20}`,
        });
  }
  return { date: latestSignalDate(), scanned: codes.length, added };
}

// ---------- 列表 ----------

const SELECT_ROWS = `SELECT a.id, a.code, c.name, a.kind, a.detail, a.signal_date, (h.code IS NOT NULL) AS in_holdings,
    a.inst_net, a.close, a.notified_at, a.notify_error
  FROM chip_alerts a LEFT JOIN companies c ON c.code = a.code LEFT JOIN holdings h ON h.code = a.code`;

/** 最近 days 個交易日的訊號；onlyHoldings = 只列「現在的」自選股 */
export function listSignals(days = 10, onlyHoldings = true, code?: string): SignalRow[] {
  const cutoff = recentTradingDays(days).at(-1) ?? "0000";
  return getDb()
    .prepare(
      `${SELECT_ROWS} WHERE a.kind IN (${KINDS_SQL}) AND a.signal_date >= ?
       ${onlyHoldings ? "AND h.code IS NOT NULL" : ""} ${code ? "AND a.code = ?" : ""}
       ORDER BY a.signal_date DESC, in_holdings DESC, a.kind, a.code`,
    )
    .all(...(code ? [cutoff, code] : [cutoff])) as SignalRow[];
}

/** 還沒推播、最近 3 個交易日內的訊號 */
export function pendingSignals(): SignalRow[] {
  const types = getNotifyTypes();
  const kinds = SIGNAL_KINDS.filter((k) => types[k]);
  if (!kinds.length) return [];
  const cutoff = recentTradingDays(3).at(-1) ?? "0000";
  return getDb()
    .prepare(
      `${SELECT_ROWS} WHERE a.notified_at IS NULL AND a.signal_date >= ? AND a.kind IN (${kinds.map((k) => `'${k}'`).join(",")})
       ${getBottomScope() === "all" ? "" : "AND h.code IS NOT NULL"}
       ORDER BY in_holdings DESC, a.kind, a.code`,
    )
    .all(cutoff) as SignalRow[];
}
