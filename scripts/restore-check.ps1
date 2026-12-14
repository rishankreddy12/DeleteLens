param([switch]$Testing)
$ErrorActionPreference='Stop'
. "$PSScriptRoot\credentials.ps1"
$bin='C:\Program Files\PostgreSQL\18\bin'
$dir=Join-Path $env:LOCALAPPDATA 'DeleteLens\Owner'
if($Testing){$dir=Join-Path $env:LOCALAPPDATA 'DeleteLens\Verification'}
$latest=Get-ChildItem "$dir\backups" -Directory | Where-Object {Test-Path (Join-Path $_.FullName VERIFIED)} | Sort-Object Name -Descending | Select-Object -First 1
if(!$latest){throw 'No verified backup found.'}
$source=$latest.FullName
$copy=Join-Path $dir ('restore-check-'+[guid]::NewGuid().ToString('N'))
& "$bin\pg_verifybackup.exe" "$source\data"
if($LASTEXITCODE){throw 'Backup was modified.'}
Copy-Item -LiteralPath "$source\data" -Destination $copy -Recurse
Start-LensDatabase $copy "$dir\restore-check.log" '55482'
try{
 $env:PGPASSWORD=Read-LensSecret "$source\app.dpapi"
 & "$bin\psql.exe" -X -w -h 127.0.0.1 -p 55482 -U lens_app -d deletelens -v ON_ERROR_STOP=1 -c 'select count(*) as restored_workspaces from workspaces;select count(*) as restored_reports from history;'
 if($LASTEXITCODE){throw 'Metadata did not restore.'}
 $env:PGPASSWORD=Read-LensSecret "$source\sandbox.dpapi"
 & "$bin\psql.exe" -X -w -h 127.0.0.1 -p 55482 -U lens_sandbox -d playground -v ON_ERROR_STOP=1 -c "select count(*) as restored_schemas from pg_namespace where nspname like 'w%';"
 if($LASTEXITCODE){throw 'Sandbox did not restore.'}
}finally{
 Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
 & "$bin\pg_ctl.exe" -D $copy -m fast -w stop
 Write-Output "Check copy retained at $copy"
}
