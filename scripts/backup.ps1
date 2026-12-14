param([switch]$Testing)
$ErrorActionPreference='Stop'
. "$PSScriptRoot\credentials.ps1"
$bin='C:\Program Files\PostgreSQL\18\bin'
$dir=Join-Path $env:LOCALAPPDATA 'DeleteLens\Owner'
$port='55480'
if($Testing){$dir=Join-Path $env:LOCALAPPDATA 'DeleteLens\Verification';$port='55481'}
$target=Join-Path $dir ('backups\'+(Get-Date -Format 'yyyyMMdd-HHmmss-fff'))
if(!(Test-Path "$dir\data\PG_VERSION")){throw 'Start this installation before backing it up.'}
New-Item -ItemType Directory $target | Out-Null
$env:PGPASSWORD=Read-LensSecret "$dir\cluster.dpapi"
try{
 & "$bin\pg_basebackup.exe" -h 127.0.0.1 -p $port -U postgres -w -D "$target\data" -X stream --checkpoint=fast --manifest-checksums=SHA256
 if($LASTEXITCODE){throw 'Backup failed. Do not use this directory.'}
 & "$bin\pg_verifybackup.exe" "$target\data"
 if($LASTEXITCODE){throw 'Backup validation failed.'}
 foreach($key in 'app','cluster','migrate','owner','sandbox'){
  Copy-Item -LiteralPath "$dir\$key.dpapi" -Destination $target
 }
 "Verified $(Get-Date -Format o)" | Set-Content "$target\VERIFIED"
 Write-Output "Verified local backup at $target"
}finally{Remove-Item Env:PGPASSWORD}

