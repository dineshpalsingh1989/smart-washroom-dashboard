# Smart Washroom box installer for Windows. Run again later to update (your data and passwords are kept).
#   irm https://raw.githubusercontent.com/dineshpalsingh1989/smart-washroom-dashboard/main/install.ps1 | iex
# Options (environment variables): APP_DIR (program folder), DATA_HOME (data folder), ZIP_URL (another package), NO_START=1, NO_SHORTCUTS=1.
$ErrorActionPreference = 'Stop'
$Repo = 'dineshpalsingh1989/smart-washroom-dashboard'
$App = if ($env:APP_DIR) { $env:APP_DIR } else { Join-Path $env:LOCALAPPDATA 'SmartWashroom' }
$Data = if ($env:DATA_HOME) { $env:DATA_HOME } else { Join-Path $env:USERPROFILE 'SmartWashroomData' }
$ZipUrl = if ($env:ZIP_URL) { $env:ZIP_URL } else { "https://github.com/$Repo/releases/latest/download/smart-washroom-box.zip" }

function Test-NodeOk {
  try { $p = ((& node -v) -replace '^v', '').Split('.'); return ([int]$p[0] -gt 22) -or ([int]$p[0] -eq 22 -and [int]$p[1] -ge 13) } catch { return $false }
}
function New-Password {
  $chars = [char[]]'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'; $bytes = New-Object byte[] 14
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
}

Write-Host '== Smart Washroom box installer ==' -ForegroundColor Cyan
if (-not (Test-NodeOk)) {
  Write-Host 'Installing Node.js (LTS)...'
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { throw 'Please install Node.js 22.13 or newer from https://nodejs.org, then run this again.' }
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
  New-Item -ItemType Directory -Force $App, $Data | Out-Null
  Copy-Item (Join-Path $tmp 'smart-washroom-box\*') $App -Recurse -Force
} finally { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }

# where the data lives (the setup page can move it to another drive later)
$loc = Join-Path $App 'data-location.json'
if (-not (Test-Path $loc)) { [IO.File]::WriteAllText($loc, (@{ dir = $Data } | ConvertTo-Json)) } # no BOM

$envFile = Join-Path $Data 'box.env'
if (-not (Test-Path $envFile)) {
  "ADMIN_PASSWORD=$(New-Password)`nMQTT_USER=gateway`nMQTT_PASS=$(New-Password)`nSERVICE=1" | Set-Content $envFile -Encoding ascii
}

# Launcher: loads the passwords, runs the box, starts it again if it stops (for example after moving the data).
$launcher = Join-Path $App 'start-box.ps1'
@"
Get-Content '$envFile' | Where-Object { `$_ -match '^\s*([A-Z_]+)=(.*)$' } | ForEach-Object { Set-Item "env:`$(`$Matches[1])" `$Matches[2] }
Set-Location '$App\server'
while (`$true) { & '$node' '$App\server\index.js'; Start-Sleep 3 }
"@ | Set-Content $launcher -Encoding utf8
$cmd = Join-Path $App 'Start Smart Washroom box.cmd'
"@start `"Smart Washroom box`" /min powershell -NoProfile -ExecutionPolicy Bypass -File `"$launcher`"" | Set-Content $cmd -Encoding ascii

if (-not $env:NO_SHORTCUTS) {
  $shell = New-Object -ComObject WScript.Shell
  $targets = @([Environment]::GetFolderPath('Desktop'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'), (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup'))
  foreach ($dir in $targets) {
    $lnk = $shell.CreateShortcut((Join-Path $dir 'Smart Washroom box.lnk')); $lnk.TargetPath = $cmd; $lnk.WorkingDirectory = $App; $lnk.WindowStyle = 7; $lnk.Save()
  }
  foreach ($dir in $targets[0..1]) { "[InternetShortcut]`nURL=http://localhost:8080/" | Set-Content (Join-Path $dir 'Smart Washroom dashboard.url') -Encoding ascii }
}

$cfg = @{}; Get-Content $envFile | ForEach-Object { if ($_ -match '^([A-Z_]+)=(.*)$') { $cfg[$Matches[1]] = $Matches[2] } }
# the address on the network with the router (not a virtual adapter), which is what the gateway can reach
$ip = (Get-NetIPConfiguration -ErrorAction SilentlyContinue | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1).IPv4Address.IPAddress
if (-not $ip) { $ip = 'localhost' }

if (-not $env:NO_START) {
  # an older copy still running: stop it so the new version starts
  Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like "*$launcher*" -or $_.CommandLine -like "*$App\server\index.js*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Process $cmd -WindowStyle Minimized
  Start-Sleep 4
  Start-Process 'http://localhost:8080/'
}

Write-Host ''
Write-Host '== Done ==' -ForegroundColor Green
Write-Host "It starts by itself when you log in (shortcut 'Smart Washroom box' on the Desktop and Start menu)."
Write-Host "Open:          http://${ip}:8080   (user: admin, password: $($cfg.ADMIN_PASSWORD))"
Write-Host "Live floor:    http://${ip}:8080/index.html?live=1"
Write-Host "Gateway MQTT:  $ip port 1883, user $($cfg.MQTT_USER), password $($cfg.MQTT_PASS)"
Write-Host "Data:          $Data   (passwords are in $envFile)"
Write-Host 'If Windows asks, allow Node.js on private networks so the gateway can reach the box.'
Write-Host 'To update later: run the same install command again.'
