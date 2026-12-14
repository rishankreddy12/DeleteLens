param([switch]$Browser)
$ErrorActionPreference='Stop'
Set-Location (Split-Path $PSScriptRoot)
if($Browser){
 . "$PSScriptRoot\credentials.ps1"
 $env:DL_VERIFY_PASSWORD=Read-LensSecret "$env:LOCALAPPDATA\DeleteLens\Verification\owner.dpapi"
 Push-Location frontend
 try{
   & ./node_modules/.bin/playwright.cmd test
   if($LASTEXITCODE){throw 'Browser tests failed'}
 }finally{Pop-Location;Remove-Item Env:DL_VERIFY_PASSWORD}
 exit 0
}
. "$PSScriptRoot\setup.ps1" -Testing
$env:DL_TEST_LOCAL='1'
try{
 mvn.cmd -B -ntp -f backend/pom.xml test
 if($LASTEXITCODE){throw 'Backend tests failed'}
}finally{Remove-Item Env:DL_PASSWORD,Env:DL_TEST_LOCAL}
npm.cmd --prefix frontend test
if($LASTEXITCODE){throw 'Frontend tests failed'}

