# Applies only the reviewed read-only reporting function to the fixed QA project.
$ErrorActionPreference = 'Stop'
$projectRef = 'pntsyrtjjpdfdswxbufb'
$dbHost = 'aws-0-ap-northeast-1.pooler.supabase.com'
$workspace = Split-Path -Parent $PSScriptRoot
$migrationDir = Join-Path $workspace 'db\postgres'
$migration = Join-Path $migrationDir '75_purchase_report_summary.sql'
$logDir = Join-Path $workspace 'qa_output'
$logFile = Join-Path $logDir 'staging-75-result.txt'
$dockerCommand = Get-Command docker.exe -ErrorAction SilentlyContinue
if ($dockerCommand) { $dockerExe = $dockerCommand.Source }
else { $dockerExe = Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\resources\bin\docker.exe' }
if (-not (Test-Path -LiteralPath $dockerExe)) { throw 'Docker was not found. Open Docker Desktop first.' }
if (-not (Test-Path -LiteralPath $migration)) { throw 'Migration 75 file is missing.' }
& $dockerExe info --format '{{.ServerVersion}}'
if ($LASTEXITCODE -ne 0) { throw 'Docker engine is not ready.' }
Write-Host "STAGING ONLY: $projectRef"
Write-Host 'Installs purchase_report_summary. Existing business records are not modified.'
$password = Read-Host 'Staging database password (hidden)' -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($password)
$previousPassword = $env:PGPASSWORD
try {
  $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  $image = 'public.ecr.aws/supabase/postgres:17.11.0.006'
  $verify = "select 'STAGING MIGRATION 75 VERIFIED' as result, to_regprocedure('public.purchase_report_summary(uuid,date,date)') is not null as function_exists;"
  $output = & $dockerExe run --rm --env PGPASSWORD --env PGSSLMODE=require --mount "type=bind,source=$migrationDir,target=/migrations,readonly" $image psql --host $dbHost --port 5432 --username "postgres.$projectRef" --dbname postgres --no-psqlrc --set ON_ERROR_STOP=1 --file /migrations/75_purchase_report_summary.sql --command $verify 2>&1
  $exitCode = $LASTEXITCODE
  New-Item -ItemType Directory -Path $logDir -Force | Out-Null
  $output | Set-Content -LiteralPath $logFile -Encoding UTF8
  $output | ForEach-Object { Write-Host $_ }
  if ($exitCode -ne 0) { throw "Migration did not complete successfully. See $logFile. Do not retry blindly." }
  if (($output -join "`n") -notmatch 'STAGING MIGRATION 75 VERIFIED') { throw 'Verification output missing.' }
  Write-Host 'Completed. Return to the chat; browser verification can now continue.'
} finally {
  $env:PGPASSWORD = $previousPassword
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  $password.Dispose()
}
