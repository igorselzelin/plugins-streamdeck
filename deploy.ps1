# Closes Rise Mode Controller, builds and installs plugins, then reopens it.
# Building with the app open fails half-way (EBUSY) and leaves a broken plugin installed.
#
#   .\deploy.ps1                    every plugin
#   .\deploy.ps1 spotify discord    only these

param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Plugins)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$all = @(Get-ChildItem $root -Directory -Filter *.sdPlugin | ForEach-Object { $_.Name -replace '\.sdPlugin$' })
if (-not $Plugins) { $Plugins = $all }

# Check everything that can be checked before touching the running app
foreach ($p in $Plugins) {
    if ($all -notcontains $p) { throw "Unknown plugin '$p'. Available: $($all -join ', ')" }
    if (-not (Test-Path "$root\$p.sdPlugin\plugin\node_modules")) { throw "Run 'npm install' in $p.sdPlugin\plugin first." }
}

function Get-AppProcesses {
    Get-Process 'Rise Mode Controller' -ErrorAction SilentlyContinue
    Get-Process app -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -like "$env:APPDATA\HotSpot\StreamDock\plugins\*" }
}

$rise = Get-Process 'Rise Mode Controller' -ErrorAction SilentlyContinue | Select-Object -First 1
$risePath = if ($rise) { $rise.Path }

Write-Host 'Closing Rise Mode...'
for ($i = 0; $i -lt 10; $i++) {
    $running = @(Get-AppProcesses)
    if (-not $running) { break }
    $running | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 1
}
if (@(Get-AppProcesses)) { throw 'Rise Mode is still running; nothing was built.' }

$failed = @()
try {
    $ErrorActionPreference = 'Continue'   # npm writes notices to stderr
    foreach ($p in $Plugins) {
        Write-Host "`n== $p"
        Push-Location "$root\$p.sdPlugin\plugin"
        try {
            & npm.cmd run build
            if ($LASTEXITCODE -ne 0) { $failed += $p }
        } finally { Pop-Location }
    }
} finally {
    if ($risePath) {
        Write-Host "`nReopening Rise Mode..."
        Start-Process $risePath -WorkingDirectory (Split-Path $risePath)
        # Optional local task that raises the app's process priority (skipped if absent)
        $task = Get-ScheduledTask -TaskName 'RiseMode-HighPriority' -ErrorAction SilentlyContinue
        if ($task) { $task | Start-ScheduledTask }
    }
}

if ($failed) {
    Write-Host "FAILED: $($failed -join ', ')" -ForegroundColor Red
    exit 1
}
Write-Host "Done: $($Plugins -join ', ')" -ForegroundColor Green
