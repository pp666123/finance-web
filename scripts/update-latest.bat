@echo off
REM 月營收／季報／報價：npm run crawl -- latest（已抓過的會略過）
REM 由 Windows 工作排程器呼叫，紀錄寫在 data\latest.log
cd /d "%~dp0.."
echo ==== %date% %time% ==== >> data\latest.log
call npm run crawl -- latest >> data\latest.log 2>&1
