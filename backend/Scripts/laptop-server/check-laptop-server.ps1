<#
.SYNOPSIS
  READ-ONLY. Will app.mapzez.com survive a closed lid and a reboot? Changes nothing.

.DESCRIPTION
  Run any time, no elevation needed. Prints PASS / FAIL / WARN per item and exits
  with the number of FAILs, so it can also run from a scheduled task.

  Run it BEFORE sending a customer a link: a link that opens onto a dead tunnel
  reads as a broken product, not as a sleeping laptop.
#>
[CmdletBinding()]
param(
    [string]$PublicUrl = 'https://app.mapzez.com'
)

$script:fail = 0
function Pass([string]$m) { Write-Host "  PASS  $m" -ForegroundColor Green }
function Fail([string]$m) { Write-Host "  FAIL  $m" -ForegroundColor Red; $script:fail++ }
function Warn([string]$m) { Write-Host "  WARN  $m" -ForegroundColor Yellow }

# Windows PowerShell 5.1 does not enable TLS 1.2 by default.
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Get-AcIndex([string]$scheme, [string]$sub, [string]$setting) {
    $out = powercfg /query $scheme $sub $setting 2>$null | Out-String
    if ($out -match 'Current AC Power Setting Index:\s+0x([0-9a-fA-F]+)') {
        return [Convert]::ToInt32($Matches[1], 16)
    }
    return $null
}

function Get-HttpStatus([string]$url) {
    try {
        $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 15 -MaximumRedirection 0
        return [int]$r.StatusCode
    } catch {
        if ($_.Exception.Response) { return [int]$_.Exception.Response.StatusCode }
        return $null
    }
}

Write-Host "`n== Power (plugged in)" -ForegroundColor Cyan
$guidPattern = '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\s+\((.+?)\)'
$schemes = powercfg /list | Select-String -Pattern $guidPattern | ForEach-Object {
    [pscustomobject]@{ Guid = $_.Matches[0].Groups[1].Value; Name = $_.Matches[0].Groups[2].Value }
}
foreach ($s in $schemes) {
    $lid   = Get-AcIndex $s.Guid '4f971e89-eebd-4455-a8de-9e59040e7347' '5ca83367-6e45-459f-a27b-476b1d01c936'
    $sleep = Get-AcIndex $s.Guid '238c9fa8-0aad-41ed-83f4-97be242c8f20' '29f6c1db-86da-48c5-9fdb-f2b67b1f44da'
    $hib   = Get-AcIndex $s.Guid '238c9fa8-0aad-41ed-83f4-97be242c8f20' '9d7815a6-7ee4-497e-8888-515a05f02364'
    if ($lid -eq 0)   { Pass "$($s.Name): closing the lid does nothing" }
    else              { Fail "$($s.Name): lid action is '$lid' (0 = do nothing; empty = hidden, run setup)" }
    if ($sleep -eq 0) { Pass "$($s.Name): never sleeps" }
    else              { Fail "$($s.Name): sleeps after $sleep s - asleep means offline on this machine" }
    if ($hib -eq 0)   { Pass "$($s.Name): never hibernates" }
    else              { Fail "$($s.Name): hibernates after $hib s" }
}

$battery = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1
if ($battery) {
    # BatteryStatus 2 = on AC power. Any other value: the AC settings above do not apply.
    if ($battery.BatteryStatus -eq 2) { Pass "on AC power (battery $($battery.EstimatedChargeRemaining)%)" }
    else { Warn "NOT on AC power right now (battery $($battery.EstimatedChargeRemaining)%) - plug it in" }
}

Write-Host "`n== Services" -ForegroundColor Cyan
$cf = Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'cloudflared*' } | Select-Object -First 1
if (-not $cf) {
    Fail 'Cloudflare tunnel is not a service - it dies with your session. Run setup.'
} else {
    if ($cf.Status -eq 'Running') { Pass "tunnel service running ($($cf.Name))" } else { Fail "tunnel service is $($cf.Status)" }
    if ($cf.StartType -eq 'Automatic') { Pass 'tunnel starts at boot' } else { Fail "tunnel start type is $($cf.StartType)" }
    $image = (Get-ItemProperty "HKLM:\SYSTEM\CurrentControlSet\Services\$($cf.Name)" -ErrorAction SilentlyContinue).ImagePath
    if ($image -match '--config') { Pass 'tunnel service points at a config file' }
    else { Fail 'tunnel service has no --config: as LocalSystem it will not find your tunnel' }
}

$pg = Get-Service -ErrorAction SilentlyContinue | Where-Object { $_.Name -like 'postgresql*' } | Select-Object -First 1
if ($pg -and $pg.Status -eq 'Running' -and $pg.StartType -eq 'Automatic') { Pass "PostgreSQL running, starts at boot ($($pg.Name))" }
elseif ($pg) { Fail "PostgreSQL is $($pg.Status) / $($pg.StartType)" }
else { Fail 'PostgreSQL service not found' }

Write-Host "`n== Docker" -ForegroundColor Cyan
$dockerSettings = @(
    (Join-Path $env:APPDATA 'Docker\settings-store.json'),
    (Join-Path $env:APPDATA 'Docker\settings.json')
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($dockerSettings) {
    $auto = (Get-Content $dockerSettings -Raw | ConvertFrom-Json).AutoStart
    if ($auto -eq $true) { Pass 'Docker Desktop starts at sign-in' }
    else { Fail 'Docker Desktop does NOT start at sign-in (Settings > General)' }
} else {
    Warn 'Docker Desktop settings file not found - cannot tell whether it starts at sign-in'
}

docker info --format '{{.ServerVersion}}' 2>$null | Out-Null
if ($LASTEXITCODE -ne 0) {
    Fail 'Docker engine is not running - nothing below can be up'
} else {
    Pass 'Docker engine running'
    $expected = 'production_frontend', 'production_backend', 'production_valhalla', 'production_nominatim',
                'production_opentripplanner', 'production_keycloak', 'production_nginx'
    foreach ($name in $expected) {
        $info = docker inspect -f '{{.State.Status}} {{.HostConfig.RestartPolicy.Name}}' $name 2>$null
        if ($LASTEXITCODE -ne 0 -or -not $info) { Fail "$name does not exist"; continue }
        $state, $policy = "$info".Trim() -split ' ', 2
        if ($state -eq 'running') { Pass "$name running" } else { Fail "$name is $state" }
        if ($policy -eq 'unless-stopped' -or $policy -eq 'always') { Pass "$name restarts on its own ($policy)" }
        else { Fail "$name restart policy is '$policy' - recreate with: docker compose -f docker-compose.mapzez.yml up -d" }
    }
}

Write-Host "`n== Sign-in after reboot" -ForegroundColor Cyan
$winlogon = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon' -ErrorAction SilentlyContinue
if ($winlogon.AutoAdminLogon -eq '1') { Pass 'automatic sign-in on - Docker comes back after a reboot' }
else { Warn 'no automatic sign-in: after any reboot the site stays down until someone signs in' }

Write-Host "`n== Reachability" -ForegroundColor Cyan
$local = Get-HttpStatus 'http://localhost:3000/'
if ($local -eq 200) { Pass 'nginx answers on localhost:3000' } else { Fail "localhost:3000 returned '$local'" }

# A protected API route must answer 401: that proves tunnel + nginx + backend are all up.
# 200 with data would mean auth is broken; a 5xx or timeout means something upstream is down.
$api = Get-HttpStatus "$PublicUrl/api/MarketPrice/stats-by-opcina"
if ($api -eq 401) { Pass "$PublicUrl reaches the backend through the tunnel (401 as expected)" }
elseif ($api -eq 200) { Fail "$PublicUrl answered 200 on a protected route - auth is NOT enforced" }
else { Fail "$PublicUrl/api returned '$api' - tunnel, nginx or backend is down" }

Write-Host ''
if ($script:fail -eq 0) { Write-Host 'All checks passed.' -ForegroundColor Green }
else { Write-Host "$($script:fail) check(s) failed." -ForegroundColor Red }
exit $script:fail
