# Installs (or removes) the elevated scheduled task that the G-Mode and CPU temperature keys
# talk to. Windows asks for administrator permission once.
#
#   .\install-gmode.ps1              install / update
#   .\install-gmode.ps1 -Uninstall   remove

param([switch]$Uninstall)

$ErrorActionPreference = 'Stop'
$TaskName = 'StreamDockGMode'

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$elevated = ([Security.Principal.WindowsPrincipal]$identity).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

if (-not $elevated) {
    $arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
    if ($Uninstall) { $arguments += ' -Uninstall' }
    Start-Process powershell.exe -Verb RunAs -ArgumentList $arguments -Wait
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($Uninstall -eq [bool]$task) { throw 'Nothing changed (was the permission request declined?).' }
    Write-Host $(if ($Uninstall) { 'G-Mode task removed.' } else { 'G-Mode task installed.' }) -ForegroundColor Green
    return
}

if ($Uninstall) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    return
}

# The helper's text goes inside the task (only administrators can change a task), so an
# ordinary program can't swap the code that runs with elevated rights
$helper = Get-Content (Join-Path $PSScriptRoot 'gmode-helper.ps1') -Raw -Encoding UTF8
$encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($helper))
$system = "$env:SystemRoot\System32"
$action = New-ScheduledTaskAction -Execute "$system\conhost.exe" `
    -Argument "--headless $system\WindowsPowerShell\v1.0\powershell.exe -NoProfile -NonInteractive -EncodedCommand $encoded"
$principal = New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType Interactive -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 12)
Register-ScheduledTask -TaskName $TaskName -Action $action -Principal $principal -Settings $settings -Force `
    -Description 'Stream Deck plugin: Dell G-Mode and CPU temperature (starts on demand)' | Out-Null
