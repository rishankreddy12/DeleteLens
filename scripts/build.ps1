$ErrorActionPreference='Stop'
Set-Location (Split-Path $PSScriptRoot)
npm.cmd --prefix frontend ci --no-fund
if($LASTEXITCODE){throw 'Dependency installation failed'}
npm.cmd --prefix frontend test
if($LASTEXITCODE){throw 'Frontend tests failed'}
npm.cmd --prefix frontend run build
if($LASTEXITCODE){throw 'Frontend build failed'}
mvn.cmd -B -ntp -f backend/pom.xml clean package -DskipTests
if($LASTEXITCODE){throw 'Backend packaging failed'}

