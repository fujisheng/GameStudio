param(
  [string]$InstDir = "",
  [string]$LegacyDir = "",
  [string]$ProductName = "GameStudio",
  [string]$DataDir = "",
  [int]$Port = 3900,
  [int]$TimeoutMs = 6000
)

$ErrorActionPreference = "Continue"

function Normalize-DirPath([string]$raw) {
  if ([string]::IsNullOrWhiteSpace($raw)) { return "" }
  $v = $raw.Trim().Trim('"').Trim().Replace("/", "\")
  while ($v.Length -gt 3 -and $v.EndsWith("\")) {
    $v = $v.Substring(0, $v.Length - 1)
  }
  return $v
}

function Test-PathUnderDir([string]$candidate, [string]$dirPath) {
  if ([string]::IsNullOrWhiteSpace($candidate) -or [string]::IsNullOrWhiteSpace($dirPath)) {
    return $false
  }
  $normCand = Normalize-DirPath $candidate
  $normDir = Normalize-DirPath $dirPath
  if (-not $normDir -or $normDir.Length -le 3) { return $false }
  if ($normCand.Equals($normDir, [System.StringComparison]::OrdinalIgnoreCase)) {
    return $true
  }
  $prefix = $normDir + "\"
  return $normCand.StartsWith($prefix, [System.StringComparison]::OrdinalIgnoreCase)
}

function Test-IsAccessDeniedText([string]$text) {
  if ([string]::IsNullOrWhiteSpace($text)) { return $false }
  return $text -match "(?i)(access\s+is\s+denied|access\s+denied|拒绝访问|unauthorizedaccess|operation\s+not\s+permitted|\bEPERM\b)"
}

function Test-PidIsAlive($procMap, [int]$targetPid) {
  if ($targetPid -le 0) { return $false }
  if ($null -ne $procMap -and $procMap.Count -gt 0) {
    return $procMap.ContainsKey($targetPid)
  }
  try {
    $null = Get-Process -Id $targetPid -ErrorAction Stop
    return $true
  } catch [System.UnauthorizedAccessException] {
    return $true
  } catch {
    if (Test-IsAccessDeniedText $_.Exception.Message) { return $true }
    return $false
  }
}

function Test-IsGameStudioServerCommand([string]$exePath, [string]$cmdLine) {
  $e = ([string]$exePath).Replace("\", "/").ToLowerInvariant()
  $c = ([string]$cmdLine).Replace("\", "/").ToLowerInvariant()
  if ($e.Contains("server-runtime") -or $c.Contains("server-runtime")) {
    return $true
  }
  if ($c.Contains("apps/server/dist/index.js")) {
    return $true
  }
  $combined = "$e $c"
  if ($combined -match "(\.gamestudio|gamestudio)" -and $combined -match "(server-runtime|apps/server/dist|gamestudio-server|server-daemon)") {
    return $true
  }
  return $false
}

function Read-PidFromFile([string]$filePath) {
  if (-not (Test-Path -LiteralPath $filePath)) {
    return @{ exists = $false; parsed = $false; pid = 0 }
  }
  try {
    $raw = [string](Get-Content -LiteralPath $filePath -Raw -ErrorAction Stop)
    $raw = $raw.Trim()
    if (-not $raw) {
      return @{ exists = $true; parsed = $false; pid = 0 }
    }
    $val = 0
    if ([int]::TryParse($raw, [ref]$val) -and $val -gt 0) {
      return @{ exists = $true; parsed = $true; pid = $val }
    }
    $obj = $raw | ConvertFrom-Json -ErrorAction Stop
    if ($null -ne $obj -and $null -ne $obj.pid) {
      $parsedPid = [int]$obj.pid
      if ($parsedPid -gt 0) {
        return @{ exists = $true; parsed = $true; pid = $parsedPid }
      }
    }
    return @{ exists = $true; parsed = $false; pid = 0 }
  } catch {
    return @{ exists = $true; parsed = $false; pid = 0 }
  }
}

function Get-AllWin32Processes {
  $procs = @()
  try {
    $procs = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue)
  } catch {
    $procs = @()
  }
  if ($procs.Count -eq 0) {
    try {
      $procs = @(Get-WmiObject Win32_Process -ErrorAction SilentlyContinue)
    } catch {
      $procs = @()
    }
  }
  return $procs
}

function Get-ProcessMap($procs) {
  $map = @{}
  foreach ($p in $procs) {
    $id = 0
    try { $id = [int]$p.ProcessId } catch { $id = 0 }
    if ($id -gt 0) {
      $map[$id] = $p
    }
  }
  return $map
}

function Get-AncestorPidSet($procMap, [int]$startPid) {
  $ancestors = New-Object 'System.Collections.Generic.HashSet[int]'
  $cur = $startPid
  for ($depth = 0; $depth -lt 64 -and $cur -gt 0; $depth++) {
    if (-not $ancestors.Add($cur)) { break }
    if (-not $procMap.ContainsKey($cur)) { break }
    $parentId = 0
    try { $parentId = [int]$procMap[$cur].ParentProcessId } catch { $parentId = 0 }
    if ($parentId -le 0 -or $parentId -eq $cur) { break }
    $cur = $parentId
  }
  return $ancestors
}

function Resolve-SystemBinary([string]$relPath) {
  $sysRoot = $env:SystemRoot
  if ([string]::IsNullOrWhiteSpace($sysRoot)) { $sysRoot = $env:WINDIR }
  if (-not [string]::IsNullOrWhiteSpace($sysRoot)) {
    $candidate = Join-Path (Join-Path $sysRoot "System32") $relPath
    if (Test-Path -LiteralPath $candidate) {
      return $candidate
    }
  }
  return [System.IO.Path]::GetFileName($relPath)
}

function Test-GameStudioHealthz([int]$targetPort) {
  if ($targetPort -le 0 -or $targetPort -gt 65535) { return $false }
  $resp = $null
  $reader = $null
  try {
    $req = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$targetPort/healthz")
    $req.Method = "GET"
    $req.Timeout = 800
    $req.ReadWriteTimeout = 800
    $req.Headers.Add("Origin", "gamestudio://localhost")
    $resp = [System.Net.HttpWebResponse]$req.GetResponse()
    if ([int]$resp.StatusCode -ne 200) { return $false }
    $allowOrigin = [string]$resp.Headers["Access-Control-Allow-Origin"]
    $reader = New-Object System.IO.StreamReader($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
    $body = $reader.ReadToEnd()
    if ([string]::IsNullOrWhiteSpace($body)) { return $false }
    $json = $body | ConvertFrom-Json -ErrorAction Stop
    if ([string]$json.status -ne "ok") { return $false }
    $hasFingerprint =
      ($allowOrigin.Trim() -eq "gamestudio://localhost") -or
      ($null -ne $json.serverVersion) -or
      ($null -ne $json.webBuildId) -or
      ($null -ne $json.loadedWebBuildId) -or
      ($null -ne $json.runnersOnline) -or
      ($null -ne $json.serverStartedAt) -or
      ($null -ne $json.serverRuntimeMode) -or
      ($null -ne $json.pendingMigrationsCount) -or
      ($null -ne $json.serverCodeStale)
    return [bool]$hasFingerprint
  } catch {
    return $false
  } finally {
    if ($null -ne $reader) { try { $reader.Dispose() } catch {} }
    if ($null -ne $resp) { try { $resp.Close() } catch {} }
  }
}

function Get-ListeningPidsOnPort([int]$targetPort) {
  $result = New-Object 'System.Collections.Generic.HashSet[int]'
  if ($targetPort -le 0 -or $targetPort -gt 65535) { return $result }
  try {
    $conns = @(Get-NetTCPConnection -LocalPort $targetPort -State Listen -ErrorAction SilentlyContinue)
    foreach ($c in $conns) {
      $own = 0
      try { $own = [int]$c.OwningProcess } catch { $own = 0 }
      if ($own -gt 0) { [void]$result.Add($own) }
    }
  } catch {}
  if ($result.Count -eq 0) {
    try {
      $netstatBin = Resolve-SystemBinary "netstat.exe"
      $out = & $netstatBin -ano 2>$null
      $suffix = ":$targetPort"
      foreach ($line in @($out)) {
        $cols = ([string]$line).Trim() -split "\s+"
        if ($cols.Count -lt 5) { continue }
        if ($cols[0].ToUpperInvariant() -ne "TCP") { continue }
        if (-not $cols[1].EndsWith($suffix)) { continue }
        $foreign = $cols[2]
        $state = $cols[3].ToUpperInvariant()
        if ($state -eq "LISTENING" -or $state -eq "LISTEN" -or $foreign -eq "0.0.0.0:0" -or $foreign -eq "[::]:0" -or $foreign -eq "*:*") {
          $parsedPid = 0
          if ([int]::TryParse($cols[4], [ref]$parsedPid) -and $parsedPid -gt 0) {
            [void]$result.Add($parsedPid)
          }
        }
      }
    } catch {}
  }
  return $result
}

$candidateInstallDirs = New-Object 'System.Collections.Generic.List[string]'
$seenInstall = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
foreach ($rawDir in @(
  $InstDir,
  $LegacyDir,
  $(if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA $ProductName } else { "" }),
  $(if ($env:LOCALAPPDATA) { Join-Path (Join-Path $env:LOCALAPPDATA "Programs") $ProductName } else { "" })
)) {
  $norm = Normalize-DirPath $rawDir
  if ($norm -and $norm.Length -gt 3 -and $seenInstall.Add($norm)) {
    [void]$candidateInstallDirs.Add($norm)
  }
}

$candidateDataDirs = New-Object 'System.Collections.Generic.List[string]'
$seenData = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
foreach ($rawData in @(
  $DataDir,
  $env:STUDIO_DATA_DIR,
  $(if ($env:USERPROFILE) { Join-Path $env:USERPROFILE ".gamestudio" } else { "" })
)) {
  $norm = Normalize-DirPath $rawData
  if ($norm -and $norm.Length -gt 3 -and $seenData.Add($norm)) {
    [void]$candidateDataDirs.Add($norm)
  }
}

$recordedPids = New-Object 'System.Collections.Generic.HashSet[int]'
foreach ($d in $candidateDataDirs) {
  foreach ($fn in @("gamestudio-server.pid", "server.lock")) {
    $meta = Read-PidFromFile (Join-Path $d $fn)
    if ($meta.parsed -and $meta.pid -gt 0) {
      [void]$recordedPids.Add([int]$meta.pid)
    }
  }
}

$procs = Get-AllWin32Processes
$procMap = Get-ProcessMap $procs
$ancestorPids = Get-AncestorPidSet $procMap $PID
$portHealthzIsGameStudio = Test-GameStudioHealthz $Port
$listeningPids = Get-ListeningPidsOnPort $Port

$targetPids = New-Object 'System.Collections.Generic.Dictionary[int, string]'
$desktopExeName = "$ProductName.exe"
$desktopPids = New-Object 'System.Collections.Generic.HashSet[int]'
foreach ($p in $procs) {
  $procId = 0
  try { $procId = [int]$p.ProcessId } catch { $procId = 0 }
  if ($procId -le 0 -or $ancestorPids.Contains($procId)) { continue }
  $name = [string]$p.Name
  $ep = [string]$p.ExecutablePath
  $cl = [string]$p.CommandLine

  if ($name -ieq $desktopExeName) {
    foreach ($idir in $candidateInstallDirs) {
      if ($ep -and (Test-PathUnderDir $ep $idir)) {
        if (-not $targetPids.ContainsKey($procId)) {
          $targetPids[$procId] = "desktop_install_dir"
          [void]$desktopPids.Add($procId)
        }
        break
      }
    }
    continue
  }

  if ($name -ine "node.exe") { continue }
  $matchReason = ""

  foreach ($idir in $candidateInstallDirs) {
    if ($ep -and (Test-PathUnderDir $ep $idir)) {
      $matchReason = "install_dir"
      break
    }
  }
  if (-not $matchReason -and (Test-IsGameStudioServerCommand $ep $cl)) {
    $matchReason = "server_signature"
  }
  if (-not $matchReason -and $recordedPids.Contains($procId)) {
    if ([string]::IsNullOrWhiteSpace($cl) -or (Test-IsGameStudioServerCommand $ep $cl)) {
      $matchReason = "recorded_pid_file"
    }
  }
  if (-not $matchReason -and $portHealthzIsGameStudio -and $listeningPids.Contains($procId)) {
    if ((Test-IsGameStudioServerCommand $ep $cl) -or ([string]::IsNullOrWhiteSpace($ep) -and [string]::IsNullOrWhiteSpace($cl))) {
      $matchReason = "port_healthz_inaccessible"
    }
  }

  if ($matchReason -and -not $targetPids.ContainsKey($procId)) {
    $targetPids[$procId] = $matchReason
  }
}

$taskkillBin = Resolve-SystemBinary "taskkill.exe"
$accessDeniedPids = New-Object 'System.Collections.Generic.HashSet[int]'
$targetedPort = $false

foreach ($kv in $targetPids.GetEnumerator()) {
  $procId = [int]$kv.Key
  $reason = [string]$kv.Value
  if ($listeningPids.Contains($procId)) { $targetedPort = $true }
  Write-Output "[gs-cleanup] stopping legacy GameStudio server PID=$procId reason=$reason"
  try {
    if ($desktopPids.Contains($procId)) {
      # Never pass /T for desktop host PIDs so an NSIS installer child can never self-terminate.
      $tkOut = (& $taskkillBin /PID $procId /F 2>&1 | Out-String).Trim()
    } else {
      $tkOut = (& $taskkillBin /PID $procId /T /F 2>&1 | Out-String).Trim()
    }
    $tkCode = $LASTEXITCODE
    if ($tkCode -ne 0 -and (Test-IsAccessDeniedText $tkOut)) {
      [void]$accessDeniedPids.Add($procId)
      Write-Output "[gs-cleanup] access denied stopping PID=$procId (manual admin stop may be required): $tkOut"
      continue
    }
    if ($tkCode -ne 0) {
      Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
    }
  } catch {
    $msg = $_.Exception.Message
    if (Test-IsAccessDeniedText $msg) {
      [void]$accessDeniedPids.Add($procId)
      Write-Output "[gs-cleanup] access denied stopping PID=${procId}: $msg"
    } else {
      Write-Output "[gs-cleanup] warning stopping PID=${procId}: $msg"
    }
  }
}

if ($targetPids.Count -gt 0) {
  $deadline = [DateTime]::UtcNow.AddMilliseconds([Math]::Max(500, $TimeoutMs))
  while ([DateTime]::UtcNow -lt $deadline) {
    $stillWaiting = $false
    $liveMap = Get-ProcessMap (Get-AllWin32Processes)
    foreach ($procId in $targetPids.Keys) {
      if ($accessDeniedPids.Contains($procId)) { continue }
      if ($liveMap.ContainsKey($procId)) {
        $stillWaiting = $true
        break
      }
    }
    if (-not $stillWaiting -and $targetedPort) {
      $remainingPortPids = Get-ListeningPidsOnPort $Port
      foreach ($rpid in $remainingPortPids) {
        if ($targetPids.ContainsKey($rpid) -and -not $accessDeniedPids.Contains($rpid)) {
          $stillWaiting = $true
          break
        }
      }
    }
    if (-not $stillWaiting) { break }
    Start-Sleep -Milliseconds 150
  }
}

# Remove stale PID/lock files ONLY if corrupt/empty or their recorded PID is confirmed dead.
$finalMap = Get-ProcessMap (Get-AllWin32Processes)
foreach ($d in $candidateDataDirs) {
  foreach ($fn in @("gamestudio-server.pid", "server.lock")) {
    $fp = Join-Path $d $fn
    $meta = Read-PidFromFile $fp
    if (-not $meta.exists) { continue }
    $shouldRemove = (-not $meta.parsed) -or (-not (Test-PidIsAlive $finalMap ([int]$meta.pid)))
    if ($shouldRemove) {
      try {
        Remove-Item -LiteralPath $fp -Force -ErrorAction SilentlyContinue
        Write-Output "[gs-cleanup] removed stale file $fp"
      } catch {
        Write-Output "[gs-cleanup] warning removing stale file ${fp}: $($_.Exception.Message)"
      }
    }
  }
}

exit 0
