param([switch]$Testing)
$ErrorActionPreference='Stop'
. "$PSScriptRoot\credentials.ps1"
$bin='C:\Program Files\PostgreSQL\18\bin'
if(!(Test-Path "$bin\pg_ctl.exe")){throw 'PostgreSQL 18 is required.'}
$dir=Join-Path $env:LOCALAPPDATA 'DeleteLens\Owner'
$env:DL_PORT='18079'
$env:DL_PG_PORT='55480'
if($Testing){
  $dir=Join-Path $env:LOCALAPPDATA 'DeleteLens\Verification'
  $env:DL_PORT='18089'
  $env:DL_PG_PORT='55481'
}
$pg=Join-Path $dir data
function Invoke-LensPostgres([string]$program,[string[]]$parameters){
  & "$bin\$program.exe" @parameters
  if($LASTEXITCODE){throw "$program failed"}
}
if(!(Test-Path $dir)){New-Item -ItemType Directory -Force $dir | Out-Null}
$sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
& icacls.exe $dir /inheritance:r /grant:r "*$($sid):(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" | Out-Null
if($LASTEXITCODE){throw 'Unable to protect private storage'}
$env:DL_OWNER_PASSWORD=New-LensSecret "$dir\owner.dpapi"
$env:DL_APP_PASSWORD=New-LensSecret "$dir\app.dpapi"
$env:DL_MIGRATION_PASSWORD=New-LensSecret "$dir\migrate.dpapi"
$env:DL_SANDBOX_PASSWORD=New-LensSecret "$dir\sandbox.dpapi"
$admin=New-LensSecret "$dir\cluster.dpapi"
if(!(Test-Path "$pg\PG_VERSION")){
  $pw=Join-Path $dir ([guid]::NewGuid().ToString('N')+'.tmp')
  try{
    $admin | Set-Content -LiteralPath $pw -Encoding ascii
    Invoke-LensPostgres initdb @('-D',$pg,'-U','postgres','-A','scram-sha-256',"--pwfile=$pw",'-E','UTF8','--locale=C')
  }finally{if(Test-Path -LiteralPath $pw){Remove-Item -LiteralPath $pw}}
}
& "$bin\pg_ctl.exe" -D $pg status | Out-Null
if($LASTEXITCODE -ne 0){
 Start-LensDatabase $pg "$dir\postgres.log" $env:DL_PG_PORT
}
function Invoke-LensSQL([string]$db,[string]$sql){
  $sql | & "$bin\psql.exe" -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p $env:DL_PG_PORT -U postgres -d $db
  if($LASTEXITCODE){throw 'PostgreSQL initialization failed'}
}
$env:PGPASSWORD=$admin
try{
  $roles=@{lens_app=$env:DL_APP_PASSWORD;lens_migrator=$env:DL_MIGRATION_PASSWORD;lens_sandbox=$env:DL_SANDBOX_PASSWORD}
  foreach($role in $roles.Keys){
    Invoke-LensSQL postgres "select 'create role $role login noinherit password ''$($roles[$role])''' where not exists (select from pg_roles where rolname='$role') \gexec"
  }
  foreach($db in 'deletelens','playground'){
    Invoke-LensSQL postgres "select 'create database $db' where not exists (select from pg_database where datname='$db') \gexec"
    Invoke-LensSQL $db "revoke all on database $db from public; revoke all on schema public from public;"
  }
  Invoke-LensSQL deletelens 'grant connect on database deletelens to lens_app,lens_migrator; grant usage on schema public to lens_app,lens_migrator; grant create on schema public to lens_migrator;'
  Invoke-LensSQL playground (Get-Content "$PSScriptRoot\provision.sql" -Raw)
}finally{
  Remove-Item Env:PGPASSWORD
  if($Testing){$env:DL_PASSWORD=$admin}
  $admin=$null
  $roles=$null
}
