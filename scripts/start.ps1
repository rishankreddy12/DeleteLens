param([switch]$Testing)
$ErrorActionPreference='Stop'
Set-Location (Split-Path $PSScriptRoot)
$jar='backend/target/deletelens-1.0.0-SNAPSHOT.jar'
if(!(Test-Path $jar)){& "$PSScriptRoot\build.ps1"}
. "$PSScriptRoot\setup.ps1" -Testing:$Testing
Remove-Item Env:DL_PASSWORD -ErrorAction SilentlyContinue
Remove-Item Env:DL_TEST_LOCAL -ErrorAction SilentlyContinue
$env:DL_ALLOWED_HOSTS=''
Write-Host "DeleteLens is starting at http://127.0.0.1:$env:DL_PORT"
Write-Host 'For the owner credential, open Owner password.cmd from this Windows account.'
try{
  & java.exe -Xmx1024m -jar $jar
  if($LASTEXITCODE){throw 'DeleteLens stopped. Check the startup log above.'}
}finally{
  Remove-Item Env:DL_OWNER_PASSWORD,Env:DL_APP_PASSWORD,Env:DL_SANDBOX_PASSWORD,Env:DL_MIGRATION_PASSWORD -ErrorAction SilentlyContinue
}

