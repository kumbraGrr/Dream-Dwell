<#
.SYNOPSIS
  Keep this laptop serving app.mapzez.com with the lid closed and after reboots.

.DESCRIPTION
  Run ONCE from an elevated Windows PowerShell (right-click > Run as administrator).
  Every step is idempotent and prints what it changed. Nothing here asks for or
  stores a password.

  What it changes:
    1. Power, PLUGGED IN ONLY, on every power scheme:
         lid close = do nothing, sleep = never, hibernate = never.
       Every scheme, not just the active one: Armoury Crate switches schemes when
       the operating mode changes (Silent / Performance / Turbo), so fixing only
       the current one silently reverts on the next mode change.
       Battery behaviour is left alone ON PURPOSE: on battery the laptop should
       still sleep, otherwise a power cut drains it to zero and it dies uncleanly.
       Why sleep matters here: this machine's standby is "S0 Low Power Idle -
       Network Disconnected". Asleep = offline, the tunnel drops, links fail.
    2. Cloudflare tunnel as a Windows service: starts at boot, restarts on crash,
       uses your existing tunnel config.

  What it does NOT do (printed at the end, do these by hand):
    - Docker Desktop autostart, automatic sign-in, battery charge limit,
      Windows Update active hours.

  Afterwards run check-laptop-server.ps1 (read-only) to verify.
#>
[CmdletBinding()]
param(
    [string]$CloudflaredExe    = 'C:\Program Files (x86)\cloudflared\cloudflared.exe',
    [string]$CloudflaredConfig = (Join-Path $env:USERPROFILE '.cloudflared\config.yml')
)

$ErrorActionPreference = 'Stop'

function Step([string]$msg) { Write-Host "`n== $msg" -ForegroundColor Cyan }
function Ok([string]$msg)   { Write-Host "   OK  $msg" -ForegroundColor Green }
function Warn([string]$msg) { Write-Host "   !!  $msg" -ForegroundColor Yellow }

# --- 0. Elevation -------------------------------------------------------------
$principal = New-Object Security.Principal.WindowsPrincipal(
    [Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run this from an elevated PowerShell (right-click > Run as administrator).'
}

# --- 1. Power (AC only) -------------------------------------------------------
Step 'Power settings when plugged in'

$SUB_BUTTONS   = '4f971e89-eebd-4455-a8de-9e59040e7347'
$LIDACTION     = '5ca83367-6e45-459f-a27b-476b1d01c936'
$SUB_SLEEP     = '238c9fa8-0aad-41ed-83f4-97be242c8f20'
$STANDBYIDLE   = '29f6c1db-86da-48c5-9fdb-f2b67b1f44da'
$HIBERNATEIDLE = '9d7815a6-7ee4-497e-8888-515a05f02364'

# ASUS's "Silent" scheme hides the lid setting. Unhiding only makes it visible in
# Control Panel; the values below apply either way.
powercfg -attributes $SUB_BUTTONS $LIDACTION -ATTRIB_HIDE | Out-Null

$guidPattern = '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\s+\((.+?)\)'
$schemes = powercfg /list | Select-String -Pattern $guidPattern | ForEach-Object {
    [pscustomobject]@{
        Guid = $_.Matches[0].Groups[1].Value
        Name = $_.Matches[0].Groups[2].Value
    }
}
if (-not $schemes) { throw 'No power schemes found in "powercfg /list" output.' }

foreach ($s in $schemes) {
    powercfg /setacvalueindex $s.Guid $SUB_BUTTONS $LIDACTION 0      # 0 = Do nothing
    if ($LASTEXITCODE -ne 0) { throw "Setting lid action failed for scheme $($s.Name)" }
    powercfg /setacvalueindex $s.Guid $SUB_SLEEP $STANDBYIDLE 0      # 0 = Never
    if ($LASTEXITCODE -ne 0) { throw "Setting sleep timeout failed for scheme $($s.Name)" }
    powercfg /setacvalueindex $s.Guid $SUB_SLEEP $HIBERNATEIDLE 0    # 0 = Never
    if ($LASTEXITCODE -ne 0) { throw "Setting hibernate timeout failed for scheme $($s.Name)" }
    Ok "$($s.Name): lid = do nothing, sleep = never, hibernate = never (plugged in)"
}
# Re-apply the active scheme so the new values take effect without a reboot.
powercfg /setactive SCHEME_CURRENT
if ($LASTEXITCODE -ne 0) { throw 'Re-activating the current power scheme failed.' }

# --- 2. Cloudflare tunnel service --------------------------------------------
Step 'Cloudflare tunnel as a Windows service'

if (-not (Test-Path $CloudflaredExe))    { throw "cloudflared not found at $CloudflaredExe" }
if (-not (Test-Path $CloudflaredConfig)) { throw "Tunnel config not found at $CloudflaredConfig" }

$svc = Get-Service -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -like 'cloudflared*' } | Select-Object -First 1
if (-not $svc) {
    & $CloudflaredExe service install
    if ($LASTEXITCODE -ne 0) { throw 'cloudflared service install failed.' }
    $svc = Get-Service | Where-Object { $_.Name -like 'cloudflared*' } | Select-Object -First 1
    if (-not $svc) { throw 'cloudflared reported success but no service exists.' }
    Ok "service '$($svc.Name)' installed"
} else {
    Ok "service '$($svc.Name)' already exists"
}

# The service runs as LocalSystem, whose profile is system32\config\systemprofile.
# On its own it would NOT find ~\.cloudflared\config.yml and would start with no
# tunnel at all. Point it at the existing config explicitly.
# Set through the registry, not "sc.exe config binPath=": Windows PowerShell 5.1
# mangles embedded quotes when passing arguments to native programs.
$imagePath = "`"$CloudflaredExe`" --config `"$CloudflaredConfig`" tunnel run"
Set-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Services\$($svc.Name)" -Name ImagePath -Value $imagePath
Set-Service -Name $svc.Name -StartupType Automatic
# Restart on crash: after 5 s, 5 s, then 30 s; reset the failure counter daily.
sc.exe failure $svc.Name reset= 86400 actions= restart/5000/restart/5000/restart/30000 | Out-Null
if ($LASTEXITCODE -ne 0) { Warn 'Could not set restart-on-failure actions (service still works).' }
Ok 'starts at boot, restarts on failure, uses your tunnel config'

$svc = Get-Service -Name $svc.Name
if ($svc.Status -eq 'Running') { Restart-Service -Name $svc.Name } else { Start-Service -Name $svc.Name }
Start-Sleep -Seconds 5
$svc = Get-Service -Name $svc.Name
if ($svc.Status -eq 'Running') {
    Ok 'tunnel service running'
} else {
    Warn "tunnel service is $($svc.Status). See Event Viewer > Windows Logs > Application."
}

# --- 3. By hand ---------------------------------------------------------------
Step 'Still to do by hand (deliberately not scripted)'
Write-Host @'
  1. Docker Desktop > Settings > General > "Start Docker Desktop when you sign in".
  2. Automatic sign-in, so a Windows Update reboot brings the site back without you:
       use Sysinternals Autologon (stores the password encrypted, unlike netplwiz).
       If Autologon/netplwiz will not offer it, turn off
       Settings > Accounts > Sign-in options > "only allow Windows Hello sign-in".
     Trade-off: anyone who opens the laptop is signed in. Lock it (Win+L) when
     you walk away.
  3. Armoury Crate > Device > Battery Health Charging > Balanced (80%).
     Plugged in 24/7 at 100% wears and can swell a laptop battery.
  4. Settings > Windows Update > Advanced options > Active hours: cover the hours
     people use the app, so updates do not reboot mid-demo.
  5. Recreate the containers so the new restart policy applies to all of them:
       docker compose -f docker-compose.mapzez.yml up -d

Then run:  .\check-laptop-server.ps1
'@
