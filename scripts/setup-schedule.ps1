# 建立 Windows 排程（執行一次即可，重跑會覆蓋舊設定）
#   powershell -ExecutionPolicy Bypass -File scripts\setup-schedule.ps1
# WakeToRun：電腦睡眠時會被喚醒來執行；StartWhenAvailable：關機錯過的，開機後補跑
$root = Split-Path -Parent $PSScriptRoot
$set  = New-ScheduledTaskSettingsSet -WakeToRun -StartWhenAvailable -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 3)
$days = 'Monday','Tuesday','Wednesday','Thursday','Friday'

function Add-Job($name, $bat, $trigger) {
  $act = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c `"$root\scripts\$bat`"" -WorkingDirectory $root
  Register-ScheduledTask -TaskName $name -Action $act -Trigger $trigger -Settings $set -Force | Out-Null
  Write-Host "已建立：$name"
}

# 1) 每個交易日 16:45：股價＋三大法人 → 訊號 → LINE
Add-Job 'Stock-Signals-1645' 'daily-signals.bat' (New-ScheduledTaskTrigger -Weekly -DaysOfWeek $days -At '16:45')
# 2) 每個交易日 21:30：補跑（櫃買法人較晚、或 16:45 時資料還沒出來）
Add-Job 'Stock-Signals-2130' 'daily-signals.bat' (New-ScheduledTaskTrigger -Weekly -DaysOfWeek $days -At '21:30')
# 3) 每週一、四 22:00：月營收／季報（月營收 1~10 號陸續公布；季報 3/31、5/15、8/14、11/14 截止）
Add-Job 'Stock-Latest-Weekly' 'update-latest.bat' (New-ScheduledTaskTrigger -Weekly -DaysOfWeek 'Monday','Thursday' -At '22:00')

Write-Host ''
Get-ScheduledTask -TaskName 'Stock-*' | Get-ScheduledTaskInfo | Format-Table TaskName, NextRunTime -AutoSize
