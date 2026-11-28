# Smart Washroom box installer for Windows. Run again later to update (your data and passwords are kept).
#   irm https://raw.githubusercontent.com/dineshpalsingh1989/smart-washroom-dashboard/main/install.ps1 | iex
# It looks for Docker first: if Docker Desktop is installed and running, the box runs as a Docker container;
# otherwise it installs Node.js (if needed) and runs the box with a start-at-login shortcut.
# Options (environment variables): USE_DOCKER=1 (must use Docker) / USE_DOCKER=0 (never), APP_DIR (program folder),
# DATA_HOME (data folder), ZIP_URL (another package), IMAGE (another Docker image), NO_START=1, NO_SHORTCUTS=1.
$ErrorActionPreference = 'Stop'
$Repo = 'dineshpalsingh1989/smart-washroom-dashboard'
$App = if ($env:APP_DIR) { $env:APP_DIR } else { Join-Path $env:LOCALAPPDATA 'SmartWashroom' }
$Data = if ($env:DATA_HOME) { $env:DATA_HOME } else { Join-Path $env:USERPROFILE 'SmartWashroomData' }
$ZipUrl = if ($env:ZIP_URL) { $env:ZIP_URL } else { "https://github.com/$Repo/releases/latest/download/smart-washroom-box.zip" }
$Image = if ($env:IMAGE) { $env:IMAGE } else { "ghcr.io/${Repo}:latest" }
$Container = 'smart-washroom'
$launcher = Join-Path $App 'start-box.ps1'
$startup = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\Smart Washroom box.lnk'

function Test-NodeOk {
  try { $p = ((& node -v) -replace '^v', '').Split('.'); return ([int]$p[0] -gt 22) -or ([int]$p[0] -eq 22 -and [int]$p[1] -ge 13) } catch { return $false }
}
# Docker usable: installed and its engine running.
function Test-DockerOk {
  if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { return $false }
  $ErrorActionPreference = 'Continue'; & docker info *> $null; return ($LASTEXITCODE -eq 0)
}
function New-Password {
  $chars = [char[]]'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'; $bytes = New-Object byte[] 14
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
}
function Stop-NodeCopy {
  Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like "*$launcher*" -or $_.CommandLine -like "*$App\server\index.js*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

Write-Host '== Smart Washroom box installer ==' -ForegroundColor Cyan
$dockerOk = Test-DockerOk
switch ($env:USE_DOCKER) {
  '1' { if (-not $dockerOk) { throw 'USE_DOCKER=1 but Docker is not installed or not running.' }; $mode = 'docker' }
  '0' { $mode = 'node' }
  default {
    $mode = if ($dockerOk) { 'docker' } else { 'node' }
    if (-not $dockerOk -and (Get-Command docker -ErrorAction SilentlyContinue)) { Write-Host 'Docker is installed but not running: installing without it. Start Docker Desktop and run this again to use it.' -ForegroundColor Yellow }
  }
}
Write-Host ("Installing with: " + $(if ($mode -eq 'docker') { 'Docker (found on this device)' } else { 'Node.js (no Docker found)' }))

# Data folder and logins, shared by both ways, so switching between Docker and Node.js keeps everything.
New-Item -ItemType Directory -Force $Data | Out-Null
$envFile = Join-Path $Data 'box.env'
if (-not (Test-Path $envFile)) {
  "ADMIN_PASSWORD=$(New-Password)`nMQTT_USER=gateway`nMQTT_PASS=$(New-Password)`nSERVICE=1" | Set-Content $envFile -Encoding ascii
}

if ($mode -eq 'docker') {
  Stop-NodeCopy
  Remove-Item $startup -ErrorAction SilentlyContinue # Docker starts the box now, not the login shortcut
  Write-Host 'Downloading the Docker image...'
  $ErrorActionPreference = 'Continue'
  & docker pull $Image; if ($LASTEXITCODE) { & docker image inspect $Image *> $null; if ($LASTEXITCODE) { throw "Could not download $Image" } }
  & docker rm -f $Container *> $null
  & docker run -d --name $Container --restart unless-stopped -p 8080:8080 -p 1883:1883 -v "${Data}:/data" --env-file $envFile $Image | Out-Null
  if ($LASTEXITCODE) { throw 'Docker could not start the box (is something else using port 8080 or 1883?)' }
  $ErrorActionPreference = 'Stop'
  $started = "It runs in Docker (container: $Container) and starts with Docker Desktop."
} else {
  if (Get-Command docker -ErrorAction SilentlyContinue) { $ErrorActionPreference = 'Continue'; & docker rm -f $Container *> $null; $ErrorActionPreference = 'Stop' } # an earlier Docker install: replace it
  if (-not (Test-NodeOk)) {
    Write-Host 'Installing Node.js (LTS)...'
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { throw 'Please install Node.js 22.13 or newer from https://nodejs.org (or Docker Desktop), then run this again.' }
    winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements --silent | Out-Null
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
    if (-not (Test-NodeOk)) { throw 'Node.js is still missing or too old. Install 22.13 or newer from https://nodejs.org, then run this again.' }
  }
  $node = (Get-Command node).Source

  Write-Host 'Downloading the box...'
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('washroom-' + [guid]::NewGuid())
  New-Item -ItemType Directory -Force $tmp | Out-Null
  try {
    if (Test-Path $ZipUrl) { Copy-Item $ZipUrl (Join-Path $tmp 'box.zip') } else { Invoke-WebRequest $ZipUrl -OutFile (Join-Path $tmp 'box.zip') -UseBasicParsing }
    Expand-Archive (Join-Path $tmp 'box.zip') $tmp -Force
    New-Item -ItemType Directory -Force $App | Out-Null
    Copy-Item (Join-Path $tmp 'smart-washroom-box\*') $App -Recurse -Force
  } finally { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }

  # where the data lives (the setup page can move it to another drive later)
  $loc = Join-Path $App 'data-location.json'
  if (-not (Test-Path $loc)) { [IO.File]::WriteAllText($loc, (@{ dir = $Data } | ConvertTo-Json)) } # no BOM

  # Launcher: loads the passwords, runs the box, starts it again if it stops (for example after moving the data).
  @"
Get-Content '$envFile' | Where-Object { `$_ -match '^\s*([A-Z_]+)=(.*)$' } | ForEach-Object { Set-Item "env:`$(`$Matches[1])" `$Matches[2] }
Set-Location '$App\server'
while (`$true) { & '$node' '$App\server\index.js'; Start-Sleep 3 }
"@ | Set-Content $launcher -Encoding utf8
  $cmd = Join-Path $App 'Start Smart Washroom box.cmd'
  "@start `"Smart Washroom box`" /min powershell -NoProfile -ExecutionPolicy Bypass -File `"$launcher`"" | Set-Content $cmd -Encoding ascii

  if (-not $env:NO_SHORTCUTS) {
    $shell = New-Object -ComObject WScript.Shell
    $targets = @([Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'), (Split-Path $startup))
    foreach ($dir in $targets) {
      $lnk = $shell.CreateShortcut((Join-Path $dir 'Smart Washroom box.lnk')); $lnk.TargetPath = $cmd; $lnk.WorkingDirectory = $App; $lnk.WindowStyle = 7; $lnk.Save()
    }
  }
  if (-not $env:NO_START) {
    Stop-NodeCopy # an older copy still running: stop it so the new version starts
    Start-Process $cmd -WindowStyle Minimized
  }
  $started = "It starts by itself when you log in (shortcut 'Smart Washroom box' on the Desktop and Start menu)."
}

if (-not $env:NO_SHORTCUTS) {
  foreach ($dir in @([Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'))) {
    "[InternetShortcut]`nURL=http://localhost:8080/" | Set-Content (Join-Path $dir 'Smart Washroom dashboard.url') -Encoding ascii
  }
}

$cfg = @{}; Get-Content $envFile | ForEach-Object { if ($_ -match '^([A-Z_]+)=(.*)$') { $cfg[$Matches[1]] = $Matches[2] } }
# the address on the network with the router (not a virtual adapter), which is what the gateway can reach
$ip = (Get-NetIPConfiguration -ErrorAction SilentlyContinue | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1).IPv4Address.IPAddress
if (-not $ip) { $ip = 'localhost' }
if (-not $env:NO_START) { Start-Sleep 4; try { Start-Process 'http://localhost:8080/' } catch { } }

Write-Host ''
Write-Host '== Done ==' -ForegroundColor Green
Write-Host $started
Write-Host "Open:          http://${ip}:8080   (user: admin, password: $($cfg.ADMIN_PASSWORD))"
Write-Host "Live floor:    http://${ip}:8080/index.html?live=1"
Write-Host "Gateway MQTT:  $ip port 1883, user $($cfg.MQTT_USER), password $($cfg.MQTT_PASS)"
Write-Host "Data:          $Data   (passwords are in $envFile)"
Write-Host 'If Windows asks, allow access on private networks so the gateway can reach the box.'
Write-Host 'To update later: run the same install command again.'
