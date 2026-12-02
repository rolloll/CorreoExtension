# Correo helper (Chrome native messaging host, helper version 2).
#
# Chrome starts this on demand (via host.bat), it reads ONE JSON request on stdin
# and answers on stdout. It is shipped inside every release zip (helper/host.ps1)
# and copied next to host.bat by install.ps1; the "update" request below also
# refreshes its own copy, so new helper features arrive with normal updates.
#
# What it may do (nothing else is accepted from the extension, and no path or URL
# comes from the extension: both are fixed by config.json):
#   ping           - report the installed extension version and helper version
#   update         - download the latest release of config.repo and mirror it
#                    into config.extDir (the folder my-settings\ is kept)
#   settingsInfo   - where the personal-settings folder is and what is in it
#   settingsRead   - read <extDir>\my-settings\correo-settings.json
#   settingsWrite  - write that file (+ rolling snapshots in backups\)
#   settingsOpen   - open the settings folder in Explorer
#
# Keep this file ASCII-only: it is run by Windows PowerShell 5.1.
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$HelperVersion = 2
$SettingsFormat = "correo-settings-v1"
$SnapshotEveryHours = 6
$KeepSnapshots = 20
$MaxReadBytes = 900000      # Chrome accepts at most 1 MB in a reply from a native host

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
# Windows PowerShell 5.1 reads BOM-less files as the ANSI code page, which garbles
# Korean text (manifest description, user names in paths): always read as UTF-8.
function Read-Json([string]$path) {
  return [IO.File]::ReadAllText($path, [Text.Encoding]::UTF8) | ConvertFrom-Json
}
$cfg = Read-Json (Join-Path $here "config.json")
$settingsDir = Join-Path $cfg.extDir "my-settings"
$settingsFile = Join-Path $settingsDir "correo-settings.json"
$backupDir = Join-Path $settingsDir "backups"
$utf8 = New-Object Text.UTF8Encoding($false)

$in = [Console]::OpenStandardInput()
$out = [Console]::OpenStandardOutput()

function Send-Reply($obj) {
  $json = $obj | ConvertTo-Json -Compress -Depth 5
  $bytes = $utf8.GetBytes($json)
  $out.Write([BitConverter]::GetBytes([int]$bytes.Length), 0, 4)
  $out.Write($bytes, 0, $bytes.Length)
  $out.Flush()
}

function Read-Exact([int]$count) {
  $buf = New-Object byte[] $count
  $got = 0
  while ($got -lt $count) {
    $r = $in.Read($buf, $got, $count - $got)
    if ($r -le 0) { return $null }
    $got += $r
  }
  return ,$buf
}

function Get-SettingsInfo {
  $exists = Test-Path $settingsFile
  $modified = ""
  if ($exists) { $modified = (Get-Item $settingsFile).LastWriteTimeUtc.ToString("o") }
  $n = 0
  if (Test-Path $backupDir) { $n = @(Get-ChildItem $backupDir -Filter "correo-settings-*.json").Count }
  return @{ ok = $true; dir = $settingsDir; exists = $exists; modified = $modified; backups = $n; helperVersion = $HelperVersion }
}

try {
  $lenBytes = Read-Exact 4
  if ($null -eq $lenBytes) { exit 0 }
  $body = Read-Exact ([BitConverter]::ToInt32($lenBytes, 0))
  $msg = $utf8.GetString($body) | ConvertFrom-Json

  if ($msg.type -eq "ping") {
    $v = ""
    $mf = Join-Path $cfg.extDir "manifest.json"
    if (Test-Path $mf) { $v = (Read-Json $mf).version }
    Send-Reply @{ ok = $true; installedVersion = $v; helperVersion = $HelperVersion }
  }
  elseif ($msg.type -eq "update") {
    $release = Invoke-RestMethod -Uri ("https://api.github.com/repos/" + $cfg.repo + "/releases/latest") -Headers @{ "User-Agent" = "correo-updater" }
    $asset = $release.assets | Where-Object { $_.name -like "Correo-v*.zip" } | Select-Object -First 1
    if (-not $asset) { throw "The release has no Correo zip file." }
    $tmp = Join-Path $env:TEMP ("correo-" + [guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory -Force -Path $tmp | Out-Null
    $zip = Join-Path $tmp $asset.name
    Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $zip -UseBasicParsing
    $stage = Join-Path $tmp "files"
    Expand-Archive -Path $zip -DestinationPath $stage -Force
    $mf = Join-Path $stage "manifest.json"
    if (-not (Test-Path $mf)) { throw "manifest.json is missing from the zip." }
    if ((Read-Json $mf).name -ne "Correo") { throw "The zip is not the Correo extension." }
    New-Item -ItemType Directory -Force -Path $cfg.extDir | Out-Null
    # /XD my-settings: the personal-settings folder lives inside the install folder
    # and must survive updates (/MIR would otherwise delete it as an "extra" folder).
    robocopy $stage $cfg.extDir /MIR /XD "my-settings" /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw ("Copying files failed (robocopy " + $LASTEXITCODE + ").") }
    # Refresh this helper from the release (the running script is already in memory).
    $newHost = Join-Path $stage "helper\host.ps1"
    if (Test-Path $newHost) { Copy-Item $newHost (Join-Path $here "host.ps1") -Force }
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
    Send-Reply @{ ok = $true; version = ([string]$release.tag_name).TrimStart("v") }
  }
  elseif ($msg.type -eq "settingsInfo") {
    Send-Reply (Get-SettingsInfo)
  }
  elseif ($msg.type -eq "settingsRead") {
    if (-not (Test-Path $settingsFile)) {
      Send-Reply @{ ok = $true; exists = $false }
    } elseif ((Get-Item $settingsFile).Length -gt $MaxReadBytes) {
      Send-Reply @{ ok = $false; error = "The settings file is too large to read (over 900 KB)." }
    } else {
      $text = [IO.File]::ReadAllText($settingsFile, [Text.Encoding]::UTF8)
      Send-Reply @{ ok = $true; exists = $true; text = $text; modified = (Get-Item $settingsFile).LastWriteTimeUtc.ToString("o") }
    }
  }
  elseif ($msg.type -eq "settingsWrite") {
    $text = [string]$msg.text
    if ($text.Length -gt 2000000) { throw "The settings text is too large." }
    $parsed = $text | ConvertFrom-Json
    if ($parsed.format -ne $SettingsFormat) { throw "That is not a Correo settings file." }
    New-Item -ItemType Directory -Force -Path $settingsDir | Out-Null
    $same = $false
    if (Test-Path $settingsFile) { $same = ([IO.File]::ReadAllText($settingsFile, [Text.Encoding]::UTF8) -ceq $text) }
    if (-not $same) {
      $tmpFile = $settingsFile + ".tmp"
      [IO.File]::WriteAllText($tmpFile, $text, $utf8)
      Move-Item $tmpFile $settingsFile -Force
    }
    # A snapshot when asked for, or when the newest one is old enough.
    New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
    $newest = Get-ChildItem $backupDir -Filter "correo-settings-*.json" | Sort-Object Name -Descending | Select-Object -First 1
    $due = ($msg.snapshot -eq $true) -or (-not $newest) -or (((Get-Date) - $newest.LastWriteTime).TotalHours -ge $SnapshotEveryHours)
    if ($due -and (-not $same -or $msg.snapshot -eq $true -or -not $newest)) {
      $name = "correo-settings-" + (Get-Date).ToString("yyyyMMdd-HHmmss") + ".json"
      [IO.File]::WriteAllText((Join-Path $backupDir $name), $text, $utf8)
      Get-ChildItem $backupDir -Filter "correo-settings-*.json" | Sort-Object Name -Descending | Select-Object -Skip $KeepSnapshots | Remove-Item -Force
    }
    $info = Get-SettingsInfo
    $info.unchanged = $same
    Send-Reply $info
  }
  elseif ($msg.type -eq "settingsOpen") {
    New-Item -ItemType Directory -Force -Path $settingsDir | Out-Null
    Start-Process explorer.exe -ArgumentList ('"' + $settingsDir + '"')
    Send-Reply @{ ok = $true; dir = $settingsDir }
  }
  else {
    Send-Reply @{ ok = $false; error = "unknown request" }
  }
}
catch {
  Send-Reply @{ ok = $false; error = ("" + $_) }
}
