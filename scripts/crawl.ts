/**
 * 用法：
 *   npm run crawl                                  # 預設：近 36 個月月營收 + 近 12 季財報
 *   npm run crawl -- revenue 2024-01 2026-09       # 指定月營收區間
 *   npm run crawl -- financials 2023Q1 2026Q2      # 指定季報區間
 *   npm run crawl -- latest                        # 只更新最新一期（OpenAPI + MOPS）
 *   npm run crawl -- daily                         # 近一年每日收盤價 + 三大法人
 *   npm run crawl -- daily 2026-01-01 2026-10-16   # 指定區間；加 --prices 或 --insti 只抓其中一種
 *   npm run crawl -- signals                       # 每日收盤後：補抓近幾天股價與法人 → 掃描自選股的買點、賣點、落底 → LINE 推播
 *   npm run crawl -- dividends [2023] [2026]          # 除權除息（配股配息）：預設近 3 年，加上除權息預告
 *   npm run crawl -- theses                        # 更新並驗證 AI 問答裡記下的假說（加 --force 強制上網重查）
 *   加上 --force 會重抓已經抓過的期間；加 --sii 或 --otc 只抓上市或上櫃
 */
import {
  crawlFinancialsRange,
  crawlRevenueRange,
  latestQuarter,
  latestRevenueMonth,
  monthRange,
  parseYM,
  parseYQ,
  quarterRange,
  updateLatest,
  updateQuotes,
  crawlDailyRange,
} from "../src/lib/data/crawler";
import { weekdays } from "../src/lib/data/crawler/daily";
import type { Market } from "../src/lib/data/crawler/store";
import { DB_PATH } from "../src/lib/data/db";
import { refreshFactors } from "../src/lib/strategy/factors";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const argv = process.argv.slice(2);
const flags = new Set(argv.filter((a) => a.startsWith("--")));
const args = argv.filter((a) => !a.startsWith("--"));
const force = flags.has("--force");
const markets: Market[] | undefined = flags.has("--sii")
  ? ["sii"]
  : flags.has("--otc")
    ? ["otc"]
    : undefined;

function backMonths(n: number) {
  const to = latestRevenueMonth();
  const d = new Date(to.year, to.month - 1 - (n - 1), 1);
  return monthRange({ year: d.getFullYear(), month: d.getMonth() + 1 }, to);
}
function backQuarters(n: number) {
  const to = latestQuarter();
  let idx = to.year * 4 + (to.quarter - 1) - (n - 1);
  const from = { year: Math.floor(idx / 4), quarter: (idx % 4) + 1 };
  return quarterRange(from, to);
}

/** 讀 .env.local（next dev 會自動讀，tsx 不會） */
function loadEnv() {
  try {
    for (const line of readFileSync(join(process.cwd(), ".env.local"), "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  } catch {}
}

async function main() {
  const [cmd = "all", a, b] = args;
  console.log(`資料庫：${DB_PATH}`);
  const t0 = Date.now();
  let total = 0;

  switch (cmd) {
    case "revenue": {
      const months = a ? monthRange(parseYM(a), b ? parseYM(b) : latestRevenueMonth()) : backMonths(36);
      console.log(`月營收：${months.length} 個月`);
      total += await crawlRevenueRange(months, { force, markets });
      break;
    }
    case "financials": {
      const qs = a ? quarterRange(parseYQ(a), b ? parseYQ(b) : latestQuarter()) : backQuarters(12);
      console.log(`季報：${qs.length} 季`);
      total += await crawlFinancialsRange(qs, { force, markets });
      break;
    }
    case "quotes":
      total += await updateQuotes();
      break;
    case "daily": {
      // npm run crawl -- daily 2025-10-01 2026-10-16   （預設近一年）
      const today = new Date();
      const iso = (d: Date) =>
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const yearAgo = new Date(today);
      yearAgo.setFullYear(today.getFullYear() - 1);
      const from = a ?? iso(yearAgo);
      const to = b ?? iso(today);
      const kinds: ("prices" | "insti")[] = flags.has("--prices")
        ? ["prices"]
        : flags.has("--insti")
          ? ["insti"]
          : ["prices", "insti"];
      // 由新到舊抓，中途停掉也已經有最近的資料可用
      const dates = weekdays(from, to).reverse();
      const perDay = kinds.length * (markets?.length ?? 2);
      console.log(
        `每日資料 ${from} ~ ${to}：${dates.length} 個平日 × ${perDay} 個請求，約 ${Math.ceil((dates.length * perDay * Number(process.env.DAILY_DELAY_MS ?? 3000)) / 60000)} 分鐘（抓過的會略過）`,
      );
      total += await crawlDailyRange(dates, { force, markets, kinds });
      {
        const { getDb } = await import("../src/lib/data/db");
        const r = getDb().prepare(`SELECT MIN(date) a, MAX(date) b, COUNT(DISTINCT date) n FROM daily_quote`).get() as { a: string; b: string; n: number };
        console.log(`資料庫目前的股價期間：${r.a} ～ ${r.b}，共 ${r.n} 個交易日`);
      }
      break;
    }
    case "latest":
      total += await updateLatest("revenue");
      total += await updateLatest("financials");
      total += await updateQuotes();
      break;
    case "all":
      total += await crawlRevenueRange(backMonths(36), { force, markets });
      total += await crawlFinancialsRange(backQuarters(12), { force, markets });
      break;
    case "factors":
      // 只重算因子表：npm run crawl -- factors
      console.log(`已重算因子表與同業排名（${refreshFactors()} 家）`);
      return;
    case "signals": {
      // 每日排程用：補抓最近 7 個平日（抓過的會略過）→ 掃描 → 推播
      loadEnv();
      const iso = (d: Date) =>
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const today = new Date();
      const weekAgo = new Date(today);
      weekAgo.setDate(today.getDate() - 9);
      const dates = weekdays(iso(weekAgo), iso(today)).reverse();
      total += await crawlDailyRange(dates, { force: false, markets });
      if (total > 0) console.log(`已重算因子表（${refreshFactors()} 家）`);
      try {
        // 除權息：今年的結果與預告（約 3 個請求）
        const { crawlDividends } = await import("../src/lib/data/crawler/dividends");
        console.log(`除權息：寫入 ${await crawlDividends([new Date().getFullYear()])} 筆`);
      } catch (err) {
        console.log(`除權息更新失敗：${err instanceof Error ? err.message : err}`);
      }
      const { scanSignals } = await import("../src/lib/notify/signals");
      const { notifyPending } = await import("../src/lib/notify/send");
      const { marketBottomStats, marketBottomList } = await import("../src/lib/signals/bottom");
      const s = scanSignals();
      console.log(`買點／賣點／落底：掃描 ${s.scanned} 檔自選股（法人資料到 ${s.date ?? "—"}），新增 ${s.added} 個訊號`);
      try {
        const list = marketBottomList(true); // 全市場最近 3 日亮燈清單（選股頁直接讀快取）
        console.log(`落底訊號全市場：最近 3 日 ${list?.items.length ?? 0} 檔亮燈`);
        const m = marketBottomStats(); // 更新全市場回測（資料沒變就直接用快取）
        console.log(`落底訊號全市場回測：${m.n} 次，20 日後平均 ${m.avg20?.toFixed(1)}%、上漲 ${m.up20?.toFixed(0)}%`);
      } catch (err) {
        console.log(`落底訊號回測失敗：${err instanceof Error ? err.message : err}`);
      }
      const n = await notifyPending();
      console.log(n.error ? `LINE：${n.error}` : n.sent ? `LINE：已推播 ${n.sent} 個訊號` : "LINE：沒有需要推播的新訊號");
      return;
    }
    case "dividends": {
      const { crawlDividends } = await import("../src/lib/data/crawler/dividends");
      const y = new Date().getFullYear();
      const from = Number(a) || y - 2;
      const to = Number(b) || y;
      const years = Array.from({ length: Math.max(1, to - from + 1) }, (_, i) => from + i);
      const n = await crawlDividends(years);
      console.log(`除權息：${years[0]}～${years.at(-1)} 年，寫入 ${n} 筆`);
      return;
    }
    case "theses": {
      loadEnv();
      const { refreshTheses } = await import("../src/lib/ai/theses");
      const r = await refreshTheses(undefined, force);
      console.log(`已驗證 ${r.checked} 個假說${r.errors.length ? `，錯誤：${r.errors.join("；")}` : ""}`);
      return;
    }
    default:
      console.log("未知指令。可用：revenue | financials | daily | quotes | latest | all | factors | dividends | theses | signals");
      process.exit(1);
  }
  console.log(`完成，共寫入 ${total} 筆，用時 ${Math.round((Date.now() - t0) / 1000)} 秒`);
  if (total > 0) {
    const n = refreshFactors();
    console.log(`已重算因子表與同業排名（${n} 家）`);
  }
}

main().catch((err) => {
  console.error(`\n爬蟲中斷：${err instanceof Error ? err.message : err}`);
  console.error("已抓好的日期都存進資料庫了，重跑同一個指令會從還沒抓的日期接著抓。");
  process.exit(1);
});
