# Run interactively from your own terminal. Never paste credentials into chat.
# Read-only remote commands: Supabase db dump. Does not restore or migrate.
param([string]$DockerPath, [string]$CliPath)
$ErrorActionPreference = 'Stop'
$repoPath = Split-Path -Parent $PSScriptRoot
if (-not $DockerPath) {
  $foundDocker = Get-Command docker.exe -ErrorAction SilentlyContinue
  if ($foundDocker) { $DockerPath = $foundDocker.Source }
}
if (-not $DockerPath -or -not (Test-Path -LiteralPath $DockerPath)) {
  throw 'Docker CLI not found. Reopen your terminal after Docker installation, or pass -DockerPath with docker.exe location.'
}
$env:PATH = (Split-Path -Parent $DockerPath) + ';' + $env:PATH
& $DockerPath info --format '{{.ServerVersion}}'
if ($LASTEXITCODE -ne 0) { throw 'Docker engine is not ready. Open Docker Desktop first.' }
if (-not $CliPath) {
  $foundCli = Get-Command supabase.exe -ErrorAction SilentlyContinue
  if ($foundCli) { $CliPath = $foundCli.Source }
  else {
    $foundCli = Get-ChildItem -LiteralPath (Join-Path $repoPath '.tmp/npm-cache/_npx') -Filter supabase.exe -Recurse -ErrorAction SilentlyContinue |
      Where-Object FullName -Match 'cli-windows-x64' | Select-Object -First 1
    if ($foundCli) { $CliPath = $foundCli.FullName }
  }
}
if (-not $CliPath -or -not (Test-Path -LiteralPath $CliPath)) { throw 'Supabase CLI not found.' }
Write-Host 'Pause all app writes until all three dumps finish.'
if ((Read-Host 'Type PAUSED after all users stop entering/editing data') -cne 'PAUSED') { throw 'Backup not started.' }
Write-Host 'Supabase live project > Connect > Session pooler > URI.'
Write-Host 'Paste the URI with [YOUR-PASSWORD] left unchanged. Then enter the password separately.'
$uriTemplate = Read-Host 'Connection URI'
if (-not $uriTemplate.Contains('[YOUR-PASSWORD]')) { throw 'Use the connection URI with the [YOUR-PASSWORD] placeholder.' }
$templateUrl = $null
if (-not [Uri]::TryCreate($uriTemplate.Replace('[YOUR-PASSWORD]','placeholder'), [UriKind]::Absolute, [ref]$templateUrl)) {
  throw 'Invalid connection URI. Copy the complete Session pooler URI from Connect.'
}
if ($templateUrl.Scheme -notin @('postgres','postgresql') -or
    -not $templateUrl.Host.EndsWith('.pooler.supabase.com') -or $templateUrl.Port -ne 5432) {
  throw 'Select Session pooler in Supabase Connect, then copy its URI again. Expected a host ending in .pooler.supabase.com on port 5432; Direct connection is not supported by this backup helper.'
}
$credential = Read-Host 'Database password (hidden)' -AsSecureString
$secretPtr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($credential)
$backupUrl = $null; $plainPassword = $null; $encodedPassword = $null
try {
  $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($secretPtr)
  $encodedPassword = [Uri]::EscapeDataString($plainPassword)
  $backupUrl = $uriTemplate.Replace('[YOUR-PASSWORD]', $encodedPassword)
  $parsedUrl = [Uri]$backupUrl
  if ($parsedUrl.Scheme -notin @('postgres','postgresql') -or $parsedUrl.Port -ne 5432) {
    throw 'Use the Session pooler PostgreSQL URI on port 5432.'
  }
  Write-Host ('Backup source host: ' + $parsedUrl.Host)
  if ((Read-Host 'Confirm this is the intended LIVE project host: type BACKUP') -cne 'BACKUP') { throw 'Canceled.' }
  # Store outside this OneDrive workspace and outside Git.
  $backupDir = Join-Path $env:LOCALAPPDATA ('KoshAgarBackups\' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [Guid]::NewGuid().ToString('N').Substring(0,8))
  New-Item -ItemType Directory -Path $backupDir | Out-Null
  'Incomplete until manifest.json exists; restore verification still required.' | Set-Content (Join-Path $backupDir 'STATUS.txt')
  $jobs = @(
    @{File='roles.sql'; Flags=@('--role-only')},
    @{File='schema.sql'; Flags=@()},
    @{File='data.sql'; Flags=@('--use-copy','--data-only','-x','storage.buckets_vectors','-x','storage.vector_indexes')}
  )
  foreach ($job in $jobs) {
    Write-Host ('Creating ' + $job.File + ' ... (first run may download a Docker image)')
    $dumpArgs = @('db','dump','--db-url',$backupUrl,'-f',(Join-Path $backupDir $job.File)) + $job.Flags
    $ErrorActionPreference = 'Continue'
    $messages = & $CliPath @dumpArgs 2>&1
    $dumpExit = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    foreach ($message in $messages) {
      $safeMessage = ([string]$message).Replace($backupUrl,'[REDACTED_URI]')
      if ($encodedPassword) { $safeMessage = $safeMessage.Replace($encodedPassword,'[REDACTED]') }
      if ($plainPassword) { $safeMessage = $safeMessage.Replace($plainPassword,'[REDACTED]') }
      Write-Host $safeMessage
    }
    if ($dumpExit -ne 0) { throw ('Dump failed for ' + $job.File + '. Backup is incomplete; do not migrate.') }
    if ((Get-Item -LiteralPath (Join-Path $backupDir $job.File)).Length -eq 0) { throw 'Empty dump file; backup incomplete.' }
  }
  $manifest = foreach ($job in $jobs) {
    $filePath = Join-Path $backupDir $job.File
    @{file=$job.File; bytes=(Get-Item -LiteralPath $filePath).Length; sha256=(Get-FileHash -LiteralPath $filePath -Algorithm SHA256).Hash}
  }
  ConvertTo-Json -InputObject @($manifest) | Set-Content (Join-Path $backupDir 'manifest.json')
  'Three dumps completed. Restore not yet verified. Storage files and custom managed-schema changes need separate review.' | Set-Content (Join-Path $backupDir 'STATUS.txt')
  Write-Host ('Backup files created: ' + $backupDir)
  Write-Host 'Keep these files private. Do not upload data.sql to chat. Next: isolated restore verification.'
} catch {
  # Avoid echoing native invocation exceptions, which may contain the URL.
  Write-Host 'Backup stopped. Do not apply migrations. Check the redacted output above; incomplete files are retained.'
  if ($backupDir) { Write-Host ('Backup folder: ' + $backupDir) }
  exit 1
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($secretPtr)
  $backupUrl = $null; $plainPassword = $null; $encodedPassword = $null; $dumpArgs = $null; $messages = $null
  $credential.Dispose()
}
