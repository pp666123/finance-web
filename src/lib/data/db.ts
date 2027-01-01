import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export const DB_PATH =
  process.env.STOCK_DB ?? path.join(process.cwd(), "data", "stock.db");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS companies (
  code        TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  market      TEXT,            -- sii 上市 / otc 上櫃
  industry    TEXT,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- 月營收（單位：千元）
CREATE TABLE IF NOT EXISTS monthly_revenue (
  code                   TEXT NOT NULL,
  year                   INTEGER NOT NULL,   -- 西元年
  month                  INTEGER NOT NULL,
  revenue                REAL,               -- 當月營收
  last_month_revenue     REAL,
  last_year_revenue      REAL,               -- 去年當月營收
  mom                    REAL,               -- 上月比較增減(%)
  yoy                    REAL,               -- 去年同月增減(%)
  cum_revenue            REAL,               -- 當月累計營收
  last_year_cum_revenue  REAL,
  cum_yoy                REAL,               -- 前期比較增減(%)
  note                   TEXT,
  source                 TEXT,
  PRIMARY KEY (code, year, month)
);

-- 季報綜合損益（MOPS 彙總表為「年初至當季累計」，單位：千元；EPS 單位：元）
CREATE TABLE IF NOT EXISTS financials (
  code               TEXT NOT NULL,
  year               INTEGER NOT NULL,       -- 西元年
  quarter            INTEGER NOT NULL,       -- 1~4
  revenue            REAL,
  cost               REAL,
  gross_profit       REAL,
  operating_income   REAL,
  non_operating      REAL,                   -- 營業外收入及支出
  pretax_income      REAL,                   -- 稅前淨利
  net_income         REAL,
  net_income_parent  REAL,
  eps                REAL,
  source             TEXT,
  PRIMARY KEY (code, year, quarter)
);

-- 每日收盤價（本益比由 EPS 自己算）
CREATE TABLE IF NOT EXISTS daily_quote (
  code    TEXT NOT NULL,
  date    TEXT NOT NULL,     -- YYYY-MM-DD
  open    REAL,
  high    REAL,
  low     REAL,
  close   REAL,
  change  REAL,
  volume  REAL,              -- 成交股數
  value   REAL,              -- 成交金額（元）
  PRIMARY KEY (code, date)
);

-- 自選股警示紀錄（同一檔、同一規則、同一期只記一次，保留首次出現時間）
CREATE TABLE IF NOT EXISTS alert_events (
  code        TEXT NOT NULL,
  rule        TEXT NOT NULL,      -- 例：rev_yoy_neg、eps_yoy_drop、core_loss
  period      TEXT NOT NULL,      -- 2026/09 或 2026Q2
  category    TEXT NOT NULL,      -- revenue / eps / margin / nonop
  severity    TEXT NOT NULL,      -- high 警示 / mid 注意 / info 提示
  title       TEXT NOT NULL,
  detail      TEXT,
  first_seen  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  last_seen   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (code, rule, period)
);

-- 儲存的選股策略（strategy 為 JSON：filters、sort、top、rebalance）
CREATE TABLE IF NOT EXISTS strategies (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  strategy    TEXT NOT NULL,
  note        TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- 程式內部設定（例如因子表上次重算時間）
CREATE TABLE IF NOT EXISTS app_meta (
  key    TEXT PRIMARY KEY,
  value  TEXT
);

-- 三大法人買賣超（單位：股；1 張 = 1000 股）
CREATE TABLE IF NOT EXISTS institutional (
  code         TEXT NOT NULL,
  date         TEXT NOT NULL,      -- YYYY-MM-DD
  foreign_net  REAL,               -- 外資（不含外資自營商）買賣超
  trust_net    REAL,               -- 投信買賣超
  dealer_net   REAL,               -- 自營商買賣超（合計）
  total_net    REAL,               -- 三大法人合計
  PRIMARY KEY (code, date)
);
CREATE INDEX IF NOT EXISTS idx_inst_date ON institutional(date);

-- 法人預估 EPS（由 Gemini + Google 搜尋查詢）
CREATE TABLE IF NOT EXISTS eps_forecast (
  code         TEXT NOT NULL,
  year         INTEGER NOT NULL,
  eps          REAL,
  source       TEXT,               -- 例：FactSet 共識、某券商
  source_date  TEXT,               -- 預估發布日期
  note         TEXT,
  links        TEXT,               -- JSON：[{title, uri}]
  fetched_at   TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (code, year)
);

-- 法人預估歷史：每次查詢都新增一筆，不覆蓋，可追蹤預估值變化
CREATE TABLE IF NOT EXISTS eps_forecast_history (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  code         TEXT NOT NULL,
  year         INTEGER NOT NULL,
  eps          REAL,
  source       TEXT,
  source_date  TEXT,
  note         TEXT,
  llm_log_id   INTEGER,            -- 對應 llm_log.id
  created_at   TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_fch_code ON eps_forecast_history(code, year, created_at);

-- 每一次呼叫 LLM 的完整紀錄（提示詞、原始回應、搜尋來源、錯誤）
CREATE TABLE IF NOT EXISTS llm_log (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  purpose        TEXT NOT NULL,      -- 例：eps_forecast
  code           TEXT,
  model          TEXT NOT NULL,
  prompt         TEXT NOT NULL,
  response_text  TEXT,               -- 模型回傳的文字
  response_json  TEXT,               -- API 完整原始回應
  parsed_json    TEXT,               -- 解析後的結果
  sources        TEXT,               -- JSON：[{title, uri}]
  status         TEXT NOT NULL,      -- ok / error
  error          TEXT,
  duration_ms    INTEGER,
  created_at     TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_llm_code ON llm_log(code, created_at);

-- AI 助理問答紀錄
CREATE TABLE IF NOT EXISTS agent_chat (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id  TEXT NOT NULL,
  question    TEXT NOT NULL,
  answer      TEXT,
  steps       TEXT,               -- JSON：每一步工具呼叫（SQL、搜尋）與結果摘要
  status      TEXT NOT NULL,      -- ok / error
  error       TEXT,
  duration_ms INTEGER,
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_agent_session ON agent_chat(session_id, id);

-- 個股 AI 問答的統整重點（每檔一列，畫面與 AI 直接讀這張）
CREATE TABLE IF NOT EXISTS stock_notes (
  code        TEXT PRIMARY KEY,
  summary     TEXT NOT NULL,       -- 條列重點，每行「- 」開頭
  qa_count    INTEGER NOT NULL DEFAULT 0,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- 統整重點的每一個版本（不覆蓋，可追溯）
CREATE TABLE IF NOT EXISTS stock_note_versions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT NOT NULL,
  summary     TEXT NOT NULL,
  chat_id     INTEGER,             -- 由哪一則問答（agent_chat.id）觸發
  llm_log_id  INTEGER,
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_note_versions ON stock_note_versions(code, id);

-- 可追蹤的假說：AI 用來解釋股價/獲利變化的原因，轉成「指標 + 方向」持續驗證
CREATE TABLE IF NOT EXISTS theses (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  code               TEXT NOT NULL,
  chat_id            INTEGER,             -- 從哪一則問答（agent_chat.id）萃取
  statement          TEXT NOT NULL,       -- 原本的解釋（引用 AI 回答）
  driver             TEXT NOT NULL,       -- 指標名稱，例：美國 CPI 年增率
  indicator_key      TEXT NOT NULL,       -- 例：us_cpi_yoy、monthly_revenue_yoy
  kind               TEXT NOT NULL,       -- macro 外部指標（上網查）/ stock 公司指標（資料庫算）
  adverse_direction  TEXT NOT NULL,       -- up / down：指標往哪個方向對股價不利
  unit               TEXT,
  baseline_value     REAL,
  baseline_period    TEXT,
  baseline_date      TEXT NOT NULL,       -- 建立假說的日期
  baseline_price     REAL,                -- 建立時的收盤價
  next_release       TEXT,                -- 指標下次公布日（YYYY-MM-DD）
  expect_text        TEXT,                -- 利空解除時的預期反應
  status             TEXT NOT NULL DEFAULT 'watching', -- watching 追蹤中 / pending 等股價反應 / holds 成立 / broken 有問題 / weakened 影響減弱 / closed 停止
  last_value         REAL,
  last_period        TEXT,
  last_check         TEXT,
  verdict            TEXT,                -- 最近一次驗證的說明
  created_at         TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at         TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_theses_code ON theses(code, status);

-- 指標觀測值（外部指標由 Gemini 上網查，附來源；公司指標由資料庫計算）
CREATE TABLE IF NOT EXISTS indicator_obs (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  indicator_key  TEXT NOT NULL,
  code           TEXT NOT NULL DEFAULT '',   -- 公司指標要區分股票；外部指標為空字串
  name           TEXT,
  value          REAL,
  unit           TEXT,
  period         TEXT NOT NULL,              -- 數值對應期間，例 2026-10
  release_date   TEXT,                       -- 公布日
  source         TEXT,                       -- db / web
  links          TEXT,                       -- JSON：[{title, uri}]
  llm_log_id     INTEGER,
  fetched_at     TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE (indicator_key, code, period)
);

-- 每次驗證的紀錄
CREATE TABLE IF NOT EXISTS thesis_checks (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  thesis_id      INTEGER NOT NULL,
  period         TEXT NOT NULL,
  value          REAL,
  change         REAL,                -- 相對基準值
  stock_return   REAL,                -- 公布後股價報酬 %
  market_return  REAL,                -- 同期 0050 報酬 %
  trading_days   INTEGER,
  verdict        TEXT NOT NULL,       -- holds / broken / weakened / pending / flat
  note           TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE (thesis_id, period)
);

-- 籌碼背離訊號（跌而法人未賣／法人確認）：每天收盤後掃描，新訊號寫入並推播 LINE
CREATE TABLE IF NOT EXISTS chip_alerts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT NOT NULL,
  kind        TEXT NOT NULL,       -- watch（跌而法人未賣）/ confirmed（法人確認）
  event_date  TEXT NOT NULL,       -- 背離成立日
  signal_date TEXT NOT NULL,       -- 這個訊號出現的交易日（watch = event_date；confirmed = 確認日）
  in_holdings INTEGER NOT NULL DEFAULT 0,
  strict      INTEGER NOT NULL DEFAULT 0,  -- 1 = 符合嚴格版
  drop_pct    REAL,
  inst_net    REAL,                -- 3 日法人合計（張）
  confirm_net REAL,                -- 確認時 5 日法人買超（張）
  close       REAL,                -- 訊號當天收盤
  notified_at TEXT,                -- LINE 推播時間（NULL = 尚未推播）
  notify_error TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  UNIQUE(code, kind, event_date)
);
CREATE INDEX IF NOT EXISTS idx_chip_alerts_date ON chip_alerts(signal_date);

-- 選股策略的 LINE 提醒訂閱（個股 × 訊號種類）
CREATE TABLE IF NOT EXISTS strategy_watch (
  code       TEXT NOT NULL,
  kind       TEXT NOT NULL,          -- drop_sold（急跌時法人有賣）/ drop_unsold（急跌時法人沒賣）/ sell（賣點規則）/ buy（買點規則）
  rule_id    TEXT NOT NULL DEFAULT '',  -- 規則代號（sell / buy 才有）
  rule_label TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (code, kind)
);

-- 個股新聞（Google 新聞 RSS）
CREATE TABLE IF NOT EXISTS news (
  code          TEXT NOT NULL,
  link          TEXT NOT NULL,
  title         TEXT NOT NULL,
  source        TEXT,
  published_at  TEXT,              -- ISO 時間
  fetched_at    TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (code, link)
);
CREATE INDEX IF NOT EXISTS idx_news_code_time ON news(code, published_at);

-- 我的持股清單（只記代號，方便快速查看個股）
CREATE TABLE IF NOT EXISTS holdings (
  code      TEXT PRIMARY KEY,
  added_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

-- 除權除息（配股配息）：證交所 TWT49U／櫃買 exDailyQ 的計算結果，加上預告表（status = upcoming）
CREATE TABLE IF NOT EXISTS dividends (
  code        TEXT NOT NULL,
  ex_date     TEXT NOT NULL,       -- 除權息交易日 YYYY-MM-DD
  market      TEXT NOT NULL,       -- sii / otc
  kind        TEXT NOT NULL,       -- 息 / 權 / 權息 / 增資（現金增資除權，不是股利，畫面不顯示）
  cash        REAL,                -- 每股現金股利（元）
  stock_per_k REAL,                -- 每千股無償配股（股）
  pre_close   REAL,                -- 除權息前收盤價（填息的目標價）
  ref_price   REAL,                -- 除權息參考價
  value       REAL,                -- 權值＋息值
  status      TEXT NOT NULL DEFAULT 'done',  -- done / upcoming
  detail_ok   INTEGER NOT NULL DEFAULT 1,    -- 0 = 上市的權／權息還沒查詳細資料（現金和配股要另外拆）
  fetched_at  TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (code, ex_date)
);
CREATE INDEX IF NOT EXISTS idx_dividends_date ON dividends(ex_date);

-- 本益比筆記的版本：每次更新（手寫、Gemini、還原）都新增一筆，不覆蓋；畫面預設讀最新一筆
CREATE TABLE IF NOT EXISTS pe_note_versions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT NOT NULL,
  origin      TEXT NOT NULL,       -- manual 手寫 / gemini / restore 還原舊版
  note        TEXT NOT NULL,       -- JSON：{updated, scenarios（EPS 情境）, ladder（本益比位階）}
  price       REAL,                -- 存檔時的收盤價
  price_date  TEXT,
  ttm_eps     REAL,                -- 存檔時的近四季 EPS
  links       TEXT,                -- JSON：[{title, uri}]
  warnings    TEXT,                -- JSON：需要人工核對的地方
  llm_log_id  INTEGER,             -- 對應 llm_log.id
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_pe_note_code ON pe_note_versions(code, id);

-- 籌碼判定用的官方資料（按「用 Gemini 判定」時抓需要的幾天；不是每天都有）
CREATE TABLE IF NOT EXISTS chip_official (
  code         TEXT NOT NULL,
  date         TEXT NOT NULL,
  margin       REAL,               -- 融資餘額（張）
  margin_limit REAL,               -- 融資限額（張）
  short        REAL,               -- 融券餘額（張）
  sbl          REAL,               -- 借券賣出餘額（股）；不是總借券餘額
  daytrade     REAL,               -- 當沖成交股數
  foreign_pct  REAL,               -- 外資及陸資持股比率 %
  PRIMARY KEY (code, date)
);

-- 現金流量表與資產負債表（千元）。cfo、cfi、cff、capex、depreciation 是年初至該季的累計值，其餘是季底餘額。
-- 現金流與資產負債總額是全市場彙總；存貨、應收、應付、資本支出只有打開過個股頁的公司才有
CREATE TABLE IF NOT EXISTS fin_statement (
  code           TEXT NOT NULL,
  year           INTEGER NOT NULL,
  quarter        INTEGER NOT NULL,
  cfo            REAL,             -- 營業活動淨現金流（累計）
  cfi            REAL,             -- 投資活動淨現金流（累計）
  cff            REAL,             -- 籌資活動淨現金流（累計）
  capex          REAL,             -- 取得不動產、廠房及設備（累計，負數 = 支出）
  depreciation   REAL,             -- 折舊費用（累計）
  cash           REAL,             -- 現金及約當現金
  current_assets REAL,
  assets         REAL,
  current_liab   REAL,
  liab           REAL,
  equity         REAL,
  equity_parent  REAL,             -- 歸屬母公司業主權益
  bvps           REAL,             -- 每股參考淨值（元）
  receivables    REAL,             -- 應收票據＋應收帳款（含關係人）
  inventory      REAL,
  prepaid        REAL,
  payables       REAL,             -- 應付票據＋應付帳款（含關係人）
  PRIMARY KEY (code, year, quarter)
);
-- 哪些公司的哪一季已經抓過明細（rows = 0 代表這家沒有這種格式，例如金融業）
CREATE TABLE IF NOT EXISTS fin_detail_log (
  code       TEXT NOT NULL,
  year       INTEGER NOT NULL,
  quarter    INTEGER NOT NULL,
  rows       INTEGER NOT NULL,
  fetched_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  PRIMARY KEY (code, year, quarter)
);

-- 集保股權分散（每週）
CREATE TABLE IF NOT EXISTS chip_holders (
  code         TEXT NOT NULL,
  date         TEXT NOT NULL,
  holders      REAL,               -- 總股東數
  big_pct      REAL,               -- 持股 1,000 張以上占集保庫存 %
  big_holders  REAL,               -- 持股 1,000 張以上人數
  PRIMARY KEY (code, date)
);

-- 籌碼判定的版本：每次判定（手寫、Gemini、還原）都新增一筆，不覆蓋；畫面預設讀最新一筆
CREATE TABLE IF NOT EXISTS chip_verdict_versions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  code        TEXT NOT NULL,
  origin      TEXT NOT NULL,       -- manual 手寫 / gemini / restore 還原舊版
  light       TEXT NOT NULL,       -- 整體燈號 red / yellow / green
  note        TEXT NOT NULL,       -- JSON：{updated, light, title, summary, pros, cons, dimensions（四個維度的燈號、數字、解讀）}
  price       REAL,                -- 存檔時的收盤價
  price_date  TEXT,
  warnings    TEXT,                -- JSON：需要人工核對的地方
  llm_log_id  INTEGER,             -- 對應 llm_log.id
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_chip_verdict_code ON chip_verdict_versions(code, id);

CREATE TABLE IF NOT EXISTS crawl_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT NOT NULL,      -- revenue / financials
  market      TEXT NOT NULL,
  period      TEXT NOT NULL,      -- 2026-09 / 2026Q2
  status      TEXT NOT NULL,      -- ok / empty / error
  rows        INTEGER NOT NULL DEFAULT 0,
  message     TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);

CREATE INDEX IF NOT EXISTS idx_rev_period ON monthly_revenue(year, month);
CREATE INDEX IF NOT EXISTS idx_quote_code_date ON daily_quote(code, date);
CREATE INDEX IF NOT EXISTS idx_quote_date ON daily_quote(date);

`;

const VIEWS = `
-- 修正舊資料：產業別誤帶「單位：千元」
UPDATE companies SET industry = TRIM(SUBSTR(industry, 1, INSTR(industry, '單位') - 1))
WHERE industry LIKE '%單位%';

-- ===== 檢視表（給畫面與 AI 助理直接查詢）=====
DROP VIEW IF EXISTS v_valuation;
DROP VIEW IF EXISTS v_financials_quarter;
DROP VIEW IF EXISTS v_price_stats;
DROP VIEW IF EXISTS v_inst_stats;

-- 股價統計（依交易日倒數；收盤價未還原除權息）
-- 只看最近 320 個交易日（夠算 240 日高低點），避免每次掃整張歷史表；price_days = 這段期間有幾天股價
CREATE VIEW v_price_stats AS
WITH cut AS (SELECT MIN(date) AS d FROM (SELECT DISTINCT date FROM daily_quote ORDER BY date DESC LIMIT 320)),
p AS (
  SELECT code, date, close, change, volume,
         ROW_NUMBER() OVER (PARTITION BY code ORDER BY date DESC) AS rn
  FROM daily_quote WHERE date >= (SELECT d FROM cut) AND close IS NOT NULL
)
SELECT code,
  COUNT(*) AS price_days,                                         -- 近 320 個交易日內有幾天股價
  MAX(CASE WHEN rn = 1   THEN date END) AS last_date,
  MAX(CASE WHEN rn = 1   THEN change END) AS last_change,
  MAX(CASE WHEN rn = 1   THEN close END) AS last_close,
  MAX(CASE WHEN rn = 6   THEN close END) AS close_5d_ago,
  MAX(CASE WHEN rn = 21  THEN close END) AS close_20d_ago,
  MAX(CASE WHEN rn = 61  THEN close END) AS close_60d_ago,
  MAX(CASE WHEN rn = 121 THEN close END) AS close_120d_ago,
  MAX(CASE WHEN rn <= 240 THEN close END) AS high_240d,          -- 約 52 週最高收盤
  MIN(CASE WHEN rn <= 240 THEN close END) AS low_240d,
  AVG(CASE WHEN rn <= 20 THEN close END) AS ma20,
  AVG(CASE WHEN rn <= 60 THEN close END) AS ma60,
  AVG(CASE WHEN rn <= 20 THEN volume END) AS avg_volume_20d,     -- 股
  MAX(CASE WHEN rn = 1 THEN volume END) AS last_volume
FROM p GROUP BY code;

-- 三大法人統計（單位：張）
CREATE VIEW v_inst_stats AS
-- 只看最近 120 個交易日；inst_days = 這段期間有幾天法人資料
WITH cut AS (SELECT MIN(date) AS d FROM (SELECT DISTINCT date FROM institutional ORDER BY date DESC LIMIT 120)),
i AS (
  SELECT code, date, foreign_net, trust_net, dealer_net, total_net,
         ROW_NUMBER() OVER (PARTITION BY code ORDER BY date DESC) AS rn
  FROM institutional WHERE date >= (SELECT d FROM cut)
)
SELECT code,
  COUNT(*) AS inst_days,
  MAX(date) AS inst_last_date,
  ROUND(SUM(CASE WHEN rn <= 1  THEN foreign_net END) / 1000.0) AS foreign_1d,
  ROUND(SUM(CASE WHEN rn <= 5  THEN foreign_net END) / 1000.0) AS foreign_5d,
  ROUND(SUM(CASE WHEN rn <= 20 THEN foreign_net END) / 1000.0) AS foreign_20d,
  ROUND(SUM(CASE WHEN rn <= 1  THEN trust_net END) / 1000.0) AS trust_1d,
  ROUND(SUM(CASE WHEN rn <= 5  THEN trust_net END) / 1000.0) AS trust_5d,
  ROUND(SUM(CASE WHEN rn <= 20 THEN trust_net END) / 1000.0) AS trust_20d,
  ROUND(SUM(CASE WHEN rn <= 5  THEN total_net END) / 1000.0) AS inst_5d,
  ROUND(SUM(CASE WHEN rn <= 20 THEN total_net END) / 1000.0) AS inst_20d,
  SUM(CASE WHEN rn <= 10 AND foreign_net > 0 THEN 1 ELSE 0 END) AS foreign_buy_days_10,  -- 近 10 日外資買超天數
  SUM(CASE WHEN rn <= 10 AND trust_net > 0 THEN 1 ELSE 0 END) AS trust_buy_days_10,
  SUM(CASE WHEN rn <= 10 AND total_net > 0 THEN 1 ELSE 0 END) AS inst_buy_days_10
FROM i GROUP BY code;

-- 單季損益：由累計值換算（Q1 直接用，其餘 = 本季累計 − 上季累計）
CREATE VIEW v_financials_quarter AS
SELECT f.code, f.year, f.quarter,
  CASE WHEN f.quarter = 1 THEN f.revenue          ELSE f.revenue          - p.revenue          END AS revenue,
  CASE WHEN f.quarter = 1 THEN f.gross_profit     ELSE f.gross_profit     - p.gross_profit     END AS gross_profit,
  CASE WHEN f.quarter = 1 THEN f.operating_income ELSE f.operating_income - p.operating_income END AS operating_income,
  CASE WHEN f.quarter = 1 THEN f.non_operating    ELSE f.non_operating    - p.non_operating    END AS non_operating,
  CASE WHEN f.quarter = 1 THEN f.pretax_income    ELSE f.pretax_income    - p.pretax_income    END AS pretax_income,
  CASE WHEN f.quarter = 1 THEN f.net_income       ELSE f.net_income       - p.net_income       END AS net_income,
  ROUND(CASE WHEN f.quarter = 1 THEN f.eps        ELSE f.eps              - p.eps              END, 2) AS eps,
  f.eps AS eps_cum
FROM financials f
LEFT JOIN financials p ON p.code = f.code AND p.year = f.year AND p.quarter = f.quarter - 1;

-- 每家公司一列：最新收盤價、近四季 EPS、本益比、最新月營收
CREATE VIEW v_valuation AS
WITH ranked AS (
  SELECT code, year, quarter, eps, operating_income, non_operating, pretax_income, net_income,
         year * 4 + quarter AS idx,
         ROW_NUMBER() OVER (PARTITION BY code ORDER BY year DESC, quarter DESC) AS rn
  FROM v_financials_quarter WHERE eps IS NOT NULL
),
ttm AS (
  SELECT code, SUM(eps) AS ttm_eps, MAX(idx) AS last_idx,
         SUM(operating_income) AS op, SUM(non_operating) AS nonop,
         SUM(pretax_income) AS pretax, SUM(net_income) AS net,
         MAX(eps) AS max_q_eps, MIN(eps) AS min_q_eps
  FROM ranked WHERE rn <= 4 GROUP BY code
  HAVING COUNT(*) = 4 AND MAX(idx) - MIN(idx) = 3
),
prev AS (
  SELECT t.code, SUM(r.eps) AS prev_ttm_eps
  FROM ttm t JOIN ranked r ON r.code = t.code AND r.idx BETWEEN t.last_idx - 7 AND t.last_idx - 4
  GROUP BY t.code HAVING COUNT(*) = 4
),
ytd AS (
  SELECT f.code, f.year, f.quarter, f.eps AS eps_ytd, p.eps AS eps_ytd_ly
  FROM financials f
  LEFT JOIN financials p ON p.code = f.code AND p.year = f.year - 1 AND p.quarter = f.quarter
  WHERE f.eps IS NOT NULL
    AND f.year * 4 + f.quarter = (SELECT MAX(x.year * 4 + x.quarter) FROM financials x WHERE x.code = f.code AND x.eps IS NOT NULL)
),
lr AS (
  SELECT m.code, m.year, m.month, m.revenue, m.yoy, m.cum_yoy FROM monthly_revenue m
  WHERE m.year * 100 + m.month = (SELECT MAX(x.year * 100 + x.month) FROM monthly_revenue x WHERE x.code = m.code)
)
SELECT c.code, c.name, c.market, c.industry,
  ps.last_date AS price_date, ps.last_close AS close, ps.last_change AS change,
  ROUND(ttm.ttm_eps, 2) AS ttm_eps,
  CASE WHEN ttm.ttm_eps IS NOT NULL THEN ((ttm.last_idx - 1) / 4) || 'Q' || ((ttm.last_idx - 1) % 4 + 1) END AS ttm_last_quarter,
  CASE WHEN ttm.ttm_eps > 0 AND ps.last_close IS NOT NULL THEN ROUND(ps.last_close / ttm.ttm_eps, 2) END AS pe,
  -- 業外佔稅前淨利比例(%)：有稅前淨利與業外欄位時精算，否則用 (淨利/0.8 − 營業利益) 粗估
  ROUND(CASE
    WHEN ttm.pretax > 0 AND ttm.nonop IS NOT NULL THEN ttm.nonop * 100.0 / ttm.pretax
    WHEN ttm.net > 0 AND ttm.op IS NOT NULL THEN (ttm.net / 0.8 - ttm.op) * 100.0 / (ttm.net / 0.8)
  END, 1) AS non_op_ratio,
  -- 本業 EPS ≈ 近四季 EPS × 營業利益 ÷ 稅前淨利（只看本業賺的部分）
  ROUND(CASE
    WHEN ttm.pretax > 0 AND ttm.op IS NOT NULL THEN ttm.ttm_eps * ttm.op / ttm.pretax
    WHEN ttm.net > 0 AND ttm.op IS NOT NULL THEN ttm.ttm_eps * ttm.op / (ttm.net / 0.8)
  END, 2) AS core_eps,
  CASE
    WHEN ps.last_close IS NOT NULL AND ttm.pretax > 0 AND ttm.op > 0 THEN ROUND(ps.last_close / (ttm.ttm_eps * ttm.op / ttm.pretax), 2)
    WHEN ps.last_close IS NOT NULL AND ttm.pretax IS NULL AND ttm.net > 0 AND ttm.op > 0 THEN ROUND(ps.last_close / (ttm.ttm_eps * ttm.op / (ttm.net / 0.8)), 2)
  END AS core_pe,
  -- 單季 EPS 最大值佔近四季合計比例(%)：很高代表某一季異常跳升
  CASE WHEN ttm.ttm_eps > 0 THEN ROUND(ttm.max_q_eps * 100.0 / ttm.ttm_eps, 1) END AS max_quarter_share,
  -- 今年累計 EPS vs 去年同期累計（「EPS 比去年成長」預設用這組）
  ytd.year || 'Q' || ytd.quarter AS ytd_period,
  ytd.eps_ytd,
  ytd.eps_ytd_ly AS eps_ytd_last_year,
  CASE WHEN ytd.eps_ytd_ly IS NOT NULL AND ytd.eps_ytd_ly <> 0
       THEN ROUND((ytd.eps_ytd - ytd.eps_ytd_ly) * 100.0 / ABS(ytd.eps_ytd_ly), 1) END AS eps_ytd_growth,
  -- 近四季 vs 前四季（需要 8 季資料，不足時為 NULL）
  ROUND(prev.prev_ttm_eps, 2) AS prev_ttm_eps,
  CASE WHEN prev.prev_ttm_eps IS NOT NULL AND prev.prev_ttm_eps <> 0
       THEN ROUND((ttm.ttm_eps - prev.prev_ttm_eps) * 100.0 / ABS(prev.prev_ttm_eps), 1) END AS ttm_eps_growth,
  -- 股價動能（%）：需要足夠天數的歷史股價，不足為 NULL
  ps.price_days,
  ROUND((ps.last_close / ps.close_5d_ago - 1) * 100, 2)   AS ret_5d,
  ROUND((ps.last_close / ps.close_20d_ago - 1) * 100, 2)  AS ret_20d,
  ROUND((ps.last_close / ps.close_60d_ago - 1) * 100, 2)  AS ret_60d,
  ROUND((ps.last_close / ps.close_120d_ago - 1) * 100, 2) AS ret_120d,
  ROUND((ps.last_close / ps.high_240d - 1) * 100, 2)      AS from_high_240d,  -- 距一年高點（負數 = 低於高點幾 %）
  ROUND(ps.ma20, 2) AS ma20,
  ROUND(ps.ma60, 2) AS ma60,
  ROUND(ps.avg_volume_20d / 1000.0) AS avg_volume_20d_lots,                     -- 20 日均量（張）
  ROUND(ps.last_volume / NULLIF(ps.avg_volume_20d, 0), 2) AS volume_ratio,      -- 今日量 ÷ 20 日均量
  -- 法人籌碼（張）
  ins.inst_last_date, ins.foreign_1d, ins.foreign_5d, ins.foreign_20d,
  ins.trust_1d, ins.trust_5d, ins.trust_20d, ins.inst_5d, ins.inst_20d,
  ins.foreign_buy_days_10, ins.trust_buy_days_10, ins.inst_buy_days_10,
  lr.year AS rev_year, lr.month AS rev_month, lr.revenue AS rev_latest, lr.yoy AS rev_yoy, lr.cum_yoy AS rev_cum_yoy
FROM companies c
LEFT JOIN ttm  ON ttm.code  = c.code
LEFT JOIN prev ON prev.code = c.code
LEFT JOIN ytd  ON ytd.code  = c.code
LEFT JOIN lr   ON lr.code   = c.code
LEFT JOIN v_price_stats ps ON ps.code = c.code
LEFT JOIN v_inst_stats ins ON ins.code = c.code;
CREATE INDEX IF NOT EXISTS idx_fin_period ON financials(year, quarter);
CREATE INDEX IF NOT EXISTS idx_log_kind ON crawl_log(kind, period, status);
`;

/** 舊資料庫補欄位（SQLite 沒有 ADD COLUMN IF NOT EXISTS） */
function ensureColumns(db: Database.Database, table: string, cols: Record<string, string>) {
  const have = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));
  for (const [name, type] of Object.entries(cols)) {
    if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
  }
}

type G = typeof globalThis & { __stockDb?: Database.Database; __stockDbSchema?: string };

export function getDb(): Database.Database {
  const g = globalThis as G;
  if (!g.__stockDb) {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    const db = new Database(DB_PATH);
    db.pragma("journal_mode = WAL");
    // 爬蟲和網站同時寫入時，等久一點再放棄（重算因子、全市場掃描可能佔用寫入鎖數秒）
    db.pragma("busy_timeout = 30000");
    g.__stockDb = db;
  }
  // 開發模式熱更新時連線會沿用，schema 有變動就重新執行（CREATE IF NOT EXISTS 可重複執行）
  const version = SCHEMA + VIEWS;
  if (g.__stockDbSchema !== version) {
    const db = g.__stockDb;
    db.exec(SCHEMA);
    ensureColumns(db, "financials", { non_operating: "REAL", pretax_income: "REAL" });
    ensureColumns(db, "daily_quote", { value: "REAL" });
    ensureColumns(db, "agent_chat", { code: "TEXT" });
    ensureColumns(db, "chip_alerts", { strict: "INTEGER NOT NULL DEFAULT 0", detail: "TEXT" });
    ensureColumns(db, "alert_events", { line_at: "TEXT" });
    db.exec(`CREATE INDEX IF NOT EXISTS idx_agent_code ON agent_chat(code, id)`);
    db.exec(VIEWS);
    g.__stockDbSchema = version;
  }
  return g.__stockDb;
}
