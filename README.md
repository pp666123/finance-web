# 台股財報速查

在自己電腦上跑的台股研究工具：抓證交所、櫃買中心、公開資訊觀測站的公開資料存進本機 SQLite，查詢不需要連網。

## 功能

- **總覽**：今天的重點（自選股的買點、賣點、落底訊號與財報警示）、月營收與 EPS 排行
- **自選股**：每檔的財報健康度與最近訊號，可推播到 LINE
- **選股**：因子選股與回測、綜合評分、全市場落底清單
- **個股**：財報、估值、股利（配股配息、殖利率、填息天數）、籌碼（三大法人走向、急跌時法人動向）、買賣策略回測、新聞與筆記
- **問 AI**：用 Gemini 查資料庫並回答（選填）

## 安裝

需要 Node.js 20 以上。

```bash
npm install
cp .env.example .env.local   # 需要 AI 或 LINE 再填
```

## 抓資料

第一次要先抓資料（交易所有頻率限制，所以會跑比較久）：

```bash
npm run crawl -- all          # 近 3 年月營收與季報
npm run crawl -- daily        # 近一年每日股價與三大法人
npm run crawl -- dividends    # 近 3 年除權息
```

之後每天：

```bash
npm run crawl -- signals      # 補抓最近股價與法人 → 掃描訊號 → LINE 推播
npm run crawl -- latest       # 最新月營收、季報
```

Windows 可以執行 `powershell -ExecutionPolicy Bypass -File scripts\setup-schedule.ps1` 建立每日排程。

## 啟動

```bash
npm run fast    # 建置後啟動，http://localhost:3000
npm run dev     # 開發模式
```

## 注意

- 這是給自己在本機使用的工具，**沒有登入機制**。不要直接架在公開網路上，否則任何人都能觸發抓資料、LINE 推播和消耗你的 Gemini 額度。
- 資料來自證交所、櫃買中心、公開資訊觀測站的公開資訊，請遵守各網站的使用規範，不要調低請求間隔。
- 所有訊號與回測都只是歷史資料的統計，不構成投資建議。
