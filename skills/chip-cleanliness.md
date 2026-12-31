# Taiwan Stock True Accumulation & Chip Cleanliness Evaluator

Evaluate whether a Taiwan stock's recent institutional buying represents genuine long-term accumulation (真買盤) rather than hedged arbitrage or short-term speculation, and score its overall chip cleanliness (籌碼乾淨度).

## When to Use

- The user asks whether institutional buying (especially foreign investors) is genuine long-term accumulation (真買盤) or fake/hedged buying (假買超/真套利).
- The user asks to check if chip structure is clean (籌碼乾不乾淨).
- The user provides post-market chip data (三大法人, 融資融券, 借券賣出, 外資持股比率) or asks to search and diagnose a ticker's chip quality.
- The user wants traffic-light warning thresholds (正常/黃燈/紅燈) to monitor whether long-term institutional accumulation is reversing.

## Evaluation Workflow

### Step 1: Gather or Parse Required Chip Metrics

Collect the latest available data for the target stock over the past 5 to 20 trading days (search if not provided by the user, or note data latency if post-market tables have not yet updated):

- **Foreign Investors (外資):** Daily net buy/sell shares, consecutive buy/sell days, total ownership percentage trend (外資持股比), and estimated recent buying average price.
- **Securities Lending Short (借券賣出餘額):** Daily net change and recent 5-day trend (to detect hedged arbitrage or institutional shorting).
- **Local Investment Trusts (投信):** Daily net buy/sell shares and whether selling pressure is exhausting or handing off to foreign buyers.
- **Retail Margin & Short (融資/融券):** Margin balance trend (融資餘額增減), short balance (融券餘額), and short-to-margin ratio (券資比).
- **Custodian Brokers (optional if provided):** Whether buying concentrates in long-only custodian desks (e.g., 花旗環球, 摩根大通, 匯豐, 渣打, 瑞銀) vs. short-term day-trading branches.

### Step 2: Diagnose the 4 Core Dimensions

Evaluate each dimension and assign a status: **符合 (Pass)**, **部分符合 (Mixed)**, or **未符合 (Fail)**.

1. **真買盤檢驗 (Foreign Spot vs. Securities Lending Divergence):**
   - Pass when foreign investors steadily accumulate spot shares while securities lending short balance (借券賣出餘額) stays flat, declines, or moves within normal noise (roughly +/- 100 lots/day for mid-large caps).
   - Fail when foreign spot buying coincides with a sharp surge in securities lending short balance (classic "buy spot, short via lending" pair trade or arbitrage hedging).

2. **籌碼換手品質 (Institutional Handoff & Exhaustion):**
   - Pass when passive/seasonal selling (e.g., investment trust quarter-end/year-end window dressing) is cleanly absorbed by steady foreign or long-term buying, and seller pressure shrinks over time.
   - Mixed/Fail when both foreign and domestic institutions distribute together or dump into strength.

3. **散戶籌碼乾淨度 (Margin & Short Leverage Check):**
   - Pass when margin balance (融資餘額) stays flat or declines during pullbacks/consolidation (no crowded retail leverage catching knives) and retail short interest (融券) remains low without speculative crowding.
   - Fail when margin spikes rapidly while the stock drops or churns sideways at high levels.

4. **長線資金特徵與濃度風險 (Long-Term Holder Profile & Liquidity Risk):**
   - Check whether foreign ownership climbs in a steady staircase pattern (characteristic of sovereign/pension/value funds).
   - Explicitly flag concentration risk if foreign ownership becomes very high (e.g., > 35%-40%) while domestic institutional ownership shrinks, explaining potential thin-orderbook volatility if macro redemptions hit.

### Step 3: Output Verdict & Monitoring Traffic Light

Present a concise structured Markdown assessment:

1. **整體判定 (Overall Verdict):** State clearly whether the stock currently shows **純正長線偏多 (真買盤 + 籌碼乾淨)**, **中性換手觀察**, or **假買超/籌碼凌亂**.
2. **四大檢核表 (Markdown Table):** Columns for `檢核維度`, `最新數據/狀態`, `判定`, and `關鍵解讀`.
3. **動態預警燈號 (Monitoring Thresholds):** Provide tailored quantitative rules for when the user should re-evaluate holding vs. exiting:
   - **綠燈 (正常續抱):** Foreign buying continues or consolidates cleanly; securities lending daily swing remains modest (e.g., within ~100 lots).
   - **黃燈 (警戒盯盤):** Securities lending increases for 3+ consecutive days or jumps sharply over 1 week (e.g., +500 lots or significant % jump relative to float/volume) while price stalls.
   - **紅燈 (轉向/減碼訊號):** Securities lending surges **plus** foreign investors flip to consecutive net selling (3-5 days with expanding volume).

## Gotchas

- Never treat a single day of foreign buying as confirmed "真買盤". Always cross-check against at least 5 trading days of securities lending and margin trends.
- Always distinguish between **借券餘額 (total shares borrowed for any purpose)** and **借券賣出餘額 (shares actually borrowed and sold short)**. Only the latter signals active hedging or shorting pressure.
- Do not fabricate real-time post-market numbers if public search snapshots lag. State the exact date of the verified data and note what the user should verify in their broker app if today's update is missing.
- Keep language clear and direct in Traditional Chinese (繁體中文) matching the user's conversation style.