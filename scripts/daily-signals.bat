@echo off
REM 每日收盤後執行：補抓股價與法人 → 掃描籌碼背離訊號 → LINE 推播
REM 由 Windows 工作排程器呼叫，紀錄寫在 data\signals.log
cd /d "%~dp0.."
echo ==== %date% %time% ==== >> data\signals.log
call npm run crawl -- signals >> data\signals.log 2>&1
