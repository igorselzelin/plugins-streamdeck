# G-Mode helper for Dell G-series laptops. It needs administrator rights (the Dell firmware
# interface refuses anyone else), so it does not run from this file: install-gmode.ps1 copies
# its text into an elevated scheduled task. Editing this file changes nothing until it is
# installed again.
#
# It answers on a named pipe, only to the user who installed it, and only to three fixed
# words: "status", "toggle" (G-Mode on/off) and "info". It exits after a minute without requests.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
# An elevated script must not pick up modules from folders a normal program can write to
$env:PSModulePath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\Modules"

$PipeName = 'StreamDockGMode'
$IdleMs = 60000

# Codes of the AWCC firmware interface (same ones Linux's alienware-wmi driver uses)
$GMODE = 0xAB
$CPU_TEMP = 0x0104   # operation 4 (temperature) on sensor 0x01
$FAN_1 = 0x3205      # operation 5 (RPM) on fan 0x32
$FAN_2 = 0x3305      #                    on fan 0x33

$awcc = Get-CimInstance -Namespace root\wmi -ClassName AWCCWmiMethodFunction | Select-Object -First 1

# Returns the firmware's answer, or $null when it reports failure
function Invoke-Awcc([string]$method, [uint32]$value) {
    $r = (Invoke-CimMethod -InputObject $awcc -MethodName $method -Arguments @{ arg2 = $value }).argr
    if ($r -ge [uint32]::MaxValue - 1) { return $null }
    return $r
}

function Get-State {
    $mode = Invoke-Awcc 'Thermal_Information' 0x0B
    $shift = Invoke-Awcc 'GameShiftStatus' 0x02
    @{
        gmode   = ($mode -eq $GMODE) -or ($shift -eq 1)
        mode    = $mode
        cpuTemp = Invoke-Awcc 'Thermal_Information' $CPU_TEMP
        fan1    = Invoke-Awcc 'Thermal_Information' $FAN_1
        fan2    = Invoke-Awcc 'Thermal_Information' $FAN_2
    }
}

function Set-ThermalMode([int]$code) {
    Invoke-Awcc 'Thermal_Control' (($code -shl 8) -bor 0x01)
}

$script:previousMode = $null   # thermal mode to go back to when G-Mode is switched off

function Switch-GMode {
    $state = Get-State
    $shift = Invoke-Awcc 'GameShiftStatus' 0x02
    if ($state.gmode) {
        if ($shift -eq 1) { [void](Invoke-Awcc 'GameShiftStatus' 0x01) }
        $back = $script:previousMode
        # Unknown (G-Mode was already on): "balanced", under whichever code this model uses
        if ($null -eq $back -or $null -eq (Set-ThermalMode $back)) {
            if ($null -eq (Set-ThermalMode 0xA0)) { [void](Set-ThermalMode 0x97) }
        }
    } else {
        $script:previousMode = $state.mode
        if ($shift -eq 0) { [void](Invoke-Awcc 'GameShiftStatus' 0x01) }
        [void](Set-ThermalMode $GMODE)
    }
}

# What the firmware says it has, to diagnose a model with different sensor numbers
function Get-Info {
    $ids = foreach ($i in 0..15) { Invoke-Awcc 'Thermal_Information' (($i -shl 8) -bor 0x03) }
    @{ description = Invoke-Awcc 'Thermal_Information' 0x02; ids = @($ids) }
}

$user = [Security.Principal.WindowsIdentity]::GetCurrent().User
$rights = [IO.Pipes.PipeAccessRights]'ReadWrite, CreateNewInstance, Synchronize'
$security = New-Object IO.Pipes.PipeSecurity
$security.AddAccessRule((New-Object IO.Pipes.PipeAccessRule($user, $rights, 'Allow')))
$server = New-Object IO.Pipes.NamedPipeServerStream($PipeName, 'InOut', 1, 'Byte', 'Asynchronous', 1024, 1024, $security)

while ($true) {
    $waiting = $server.BeginWaitForConnection($null, $null)
    if (-not $waiting.AsyncWaitHandle.WaitOne($IdleMs)) { break }
    $server.EndWaitForConnection($waiting)
    try {
        $reader = New-Object IO.StreamReader($server)
        $request = $reader.ReadLineAsync()
        if ($request.Wait(2000)) {
            $answer = switch -CaseSensitive ($request.Result) {
                'status' { Get-State }
                'toggle' { Switch-GMode; Get-State }
                'info'   { Get-Info }
                default  { @{ error = 'unknown request' } }
            }
            $bytes = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json $answer -Compress) + "`n")
            $server.Write($bytes, 0, $bytes.Length)
            $server.WaitForPipeDrain()
        }
    } catch {
        try {
            $bytes = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json @{ error = "$($_.Exception.Message)" } -Compress) + "`n")
            $server.Write($bytes, 0, $bytes.Length)
            $server.WaitForPipeDrain()
        } catch { }
    }
    $server.Disconnect()
}
$server.Dispose()
