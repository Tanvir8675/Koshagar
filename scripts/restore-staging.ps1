# Restore the verified backup ONLY into a new, empty Supabase staging project.
# Never runs application migrations. Remote restore is one transaction.
param(
  [string]$BackupDir = 'C:\Users\tanvi\AppData\Local\KoshAgarBackups\20261027-133537-f8a0bc5f'
)
$ErrorActionPreference = 'Stop'
$docker = Get-Command docker.exe -ErrorAction Stop
& $docker.Source info --format '{{.ServerVersion}}'
if ($LASTEXITCODE -ne 0) { throw 'Open Docker Desktop and wait for the engine.' }
$BackupDir = (Resolve-Path -LiteralPath $BackupDir).Path
$manifest = Get-Content -LiteralPath (Join-Path $BackupDir 'manifest.json') -Raw | ConvertFrom-Json
foreach ($name in @('roles.sql','schema.sql','data.sql')) {
  $entry = @($manifest | Where-Object file -EQ $name)
  if ($entry.Count -ne 1) { throw ('Missing manifest entry: ' + $name) }
  $file = Join-Path $BackupDir $name
  if ((Get-Item -LiteralPath $file).Length -ne $entry[0].bytes -or
      (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $entry[0].sha256) {
    throw ('Backup integrity mismatch: ' + $name)
  }
}
$projectRef = (Read-Host 'NEW erp-staging project Reference ID (not the live project)').Trim()
$liveRef = 'sgkzccuaeshfjpjisxoh'
if ($projectRef -notmatch '^[a-z]{20}$' -or $projectRef -eq $liveRef) {
  throw 'A different, valid staging project Reference ID is required. Live restore is forbidden.'
}
$template = Read-Host 'NEW staging Session pooler URI, keeping [YOUR-PASSWORD]'
$uri = $null
if (-not $template.Contains('[YOUR-PASSWORD]') -or
    -not [Uri]::TryCreate($template.Replace('[YOUR-PASSWORD]','placeholder'),[UriKind]::Absolute,[ref]$uri)) {
  throw 'Invalid URI or missing password placeholder.'
}
$dbUser = [Uri]::UnescapeDataString(($uri.UserInfo -split ':',2)[0])
if ($uri.Scheme -notin @('postgres','postgresql') -or
    -not $uri.Host.EndsWith('.pooler.supabase.com') -or $uri.Port -ne 5432 -or
    $dbUser -cne ('postgres.' + $projectRef) -or $uri.AbsolutePath -ne '/postgres') {
  throw 'URI must identify this NEW staging project using the Session pooler on port 5432.'
}
Write-Host ('Target staging project: ' + $projectRef)
Write-Host 'This will copy private production data into staging. Do not connect the live app to staging.'
if ((Read-Host 'Type RESTORE-STAGING to restore into this new project') -cne 'RESTORE-STAGING') { throw 'Canceled.' }
$password = Read-Host 'NEW staging database password (hidden)' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($password)
$previousPassword = $env:PGPASSWORD
try {
  $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  $image = 'public.ecr.aws/supabase/postgres:17.11.0.006'
  # The source dump contains a platform-managed parameter grant that the
  # destination postgres role cannot issue. Omit ONLY this exact statement
  # from a derived staging file; preserve the original checksummed backup.
  $rolesText = [IO.File]::ReadAllText((Join-Path $BackupDir 'roles.sql'))
  $platformGrant = '(?m)^GRANT SET ON PARAMETER "log_min_messages" TO "supabase_realtime_admin";\r?$'
  $grantCount = [regex]::Matches($rolesText,$platformGrant).Count
  if ($grantCount -gt 1) { throw 'Unexpected duplicate platform grant. Stop for review.' }
  $stagingRoles = [regex]::Replace($rolesText,$platformGrant,'-- Platform-managed log_min_messages grant intentionally not replayed in staging.')
  $compatDir = Join-Path $BackupDir 'staging-compat'
  New-Item -ItemType Directory -Path $compatDir -Force | Out-Null
  [IO.File]::WriteAllText((Join-Path $compatDir 'roles.sql'),$stagingRoles,(New-Object Text.UTF8Encoding($false)))
  Write-Host ('Staging role compatibility: omitted ' + $grantCount + ' platform parameter grant; original backup unchanged.')
  # Read-only bind mount; password is inherited through the environment, not a URL argument.
  $base = @('run','--rm','--env','PGPASSWORD','--env','PGSSLMODE=require','--env','PGCONNECT_TIMEOUT=20',
    '--mount',('type=bind,source=' + $BackupDir + ',target=/backup,readonly'),
    '--entrypoint','psql',$image,'-X','--no-password','--host',$uri.Host,'--port','5432',
    '--username',$dbUser,'--dbname','postgres','--set','ON_ERROR_STOP=1','--set','VERBOSITY=terse')
  $guard = @'
DO $guard$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f','S'))
     OR EXISTS (SELECT 1 FROM auth.users)
     OR EXISTS (SELECT 1 FROM storage.buckets) THEN
    RAISE EXCEPTION 'STAGING_NOT_EMPTY: restore canceled';
  END IF;
END $guard$;
'@
  $restoreArgs = $base + @('--single-transaction','--command',$guard,
    '--file','/backup/staging-compat/roles.sql','--file','/backup/schema.sql',
    '--command','SET session_replication_role = replica','--file','/backup/data.sql')
  Write-Host 'Restoring into staging in a single transaction. Please wait...'
  $ErrorActionPreference = 'Continue'
  $restoreOutput = & $docker.Source @restoreArgs 2>&1
  $restoreExit = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  if ($restoreExit -ne 0) {
    # Do not print row-level SQL errors: they may include private customer data.
    Write-Host 'Restore did not complete. No migration was run. Do not retry blindly.'
    $errorFile = Join-Path $BackupDir ('staging-restore-error-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.txt')
    $restoreOutput | ForEach-Object { ([string]$_).Replace($env:PGPASSWORD,'[REDACTED]') } | Set-Content -LiteralPath $errorFile
    Write-Host ('Private diagnostic log: ' + $errorFile)
    exit 1
  }
  Write-Host 'STAGING RESTORE COMPLETED. This is not yet migration or application verification.'
  Write-Host 'Next: run the read-only reconciliation in staging and compare with the backup baseline.'
} finally {
  $env:PGPASSWORD = $previousPassword
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  $password.Dispose()
}
