param([switch]$Render,[switch]$Browser)
$ErrorActionPreference='Stop'
Set-Location (Split-Path (Split-Path $PSScriptRoot))
$run=[guid]::NewGuid().ToString('N')
$pg="dl-pg-$run"
$mysql="dl-mysql-$run"
$api="dl-spring-$run"
$env:DL_INTEGRATION_TEST='true'
$env:NODE_ENV='test'
$env:DL_ORIGIN='http://127.0.0.1:18189'
$env:DL_GATEWAY_KEY=[guid]::NewGuid().ToString('N')
$env:DL_OTP_SECRET=[guid]::NewGuid().ToString('N')
$env:DL_TEST_SQLITE_DIR=(New-Item -ItemType Directory -Path ".local/spring-$run").FullName
$env:PORT='18189'
$env:DATABASE_URL="postgresql://postgres:$run@127.0.0.1:55481/playground"
$env:DL_MYSQL_URL="mysql://lens:$run@127.0.0.1:55306/playground"
$env:DL_MYSQL_CA_PEM=''
$env:POSTGRES_PASSWORD=$run
$env:MYSQL_PASSWORD=$run
$env:MYSQL_ROOT_PASSWORD=[guid]::NewGuid().ToString("N")
$env:GMAIL_USER='sender@example.test'
$env:GMAIL_CLIENT_ID='fixture'
$env:GMAIL_CLIENT_SECRET='fixture'
$env:GMAIL_REFRESH_TOKEN='fixture'
$env:BLOB_READ_WRITE_TOKEN=''
if($env:K_SERVICE -or $env:VERCEL){throw 'Local tests only'}
try{
 $ports=@()
 if($Render){$ports=@('-p','127.0.0.1:55306:3306','-p','127.0.0.1:18189:18189')}
 docker run --pull never --rm -d --name $pg -e POSTGRES_PASSWORD -e POSTGRES_DB=playground -p 127.0.0.1:55481:5432 @ports postgres:16-alpine
 if($LASTEXITCODE){throw 'Cannot start isolated PostgreSQL'}
 $net=@('-p','127.0.0.1:55306:3306')
 if($Render){$net=@('--network',"container:$pg")}
 docker run --pull never --rm -d --name $mysql -e MYSQL_PASSWORD -e MYSQL_ROOT_PASSWORD -e MYSQL_DATABASE=playground -e MYSQL_USER=lens @net mysql:8.4
 if($LASTEXITCODE){throw 'Cannot start isolated MySQL'}
 if($Render){
   docker run --pull never --rm -d --name $api --network "container:$pg" --memory=512m --memory-swap=512m --cpus=0.5 -e DL_INTEGRATION_TEST -e PORT -e DL_GATEWAY_KEY -e DL_ORIGIN -e DL_OTP_SECRET -e GMAIL_USER -e GMAIL_CLIENT_ID -e GMAIL_CLIENT_SECRET -e GMAIL_REFRESH_TOKEN -e "DATABASE_URL=$($env:DATABASE_URL.Replace(':55481/',':5432/'))" -e "DL_MYSQL_URL=$($env:DL_MYSQL_URL.Replace(':55306/',':3306/'))" -e DL_TEST_SQLITE_DIR=/fixture --mount "type=bind,source=$env:DL_TEST_SQLITE_DIR,target=/fixture" deletelens-spring:render
   if($LASTEXITCODE){throw 'Container startup failed'}
 }else{
   $service=Start-Process -WindowStyle Hidden -FilePath java.exe -ArgumentList '-Dserver.address=127.0.0.1','-jar','cloud-backend/target/deletelens-cloud.jar' -PassThru -RedirectStandardOutput '.local/service.log' -RedirectStandardError '.local/errors.log'
 }
 for($i=0;$i -lt 60;$i++){
   if($service.HasExited){throw "Spring exited. Check .local/service.log"}
   try{if((Invoke-RestMethod "$env:DL_ORIGIN/healthz").status -eq 'up'){break}}catch{}
   Start-Sleep -Seconds 1
 }
 if($i -eq 60){throw 'Spring startup timed out'}
 for($i=0;$i -lt 60;$i++){
   docker exec $mysql mysqladmin ping -h 127.0.0.1 --silent 2>$null
   if(!$LASTEXITCODE){break}
   Start-Sleep -Seconds 1
 }
 # Verify the fixture user over TLS before the legacy localhost driver opens a connection.
 $env:MYSQL_PWD=$run
 docker exec -e MYSQL_PWD $mysql mysql --ssl-mode=REQUIRED -h 127.0.0.1 -u lens playground -e "SELECT 1"
 if($LASTEXITCODE){throw 'MySQL fixture TLS login failed'}
 $tests = @(Get-ChildItem cloud-backend/tests/*.test.mjs,frontend/cloud-tests/*.test.mjs | Where-Object { !$Render -or $_.Name -ne 'gmail.test.mjs' } | ForEach-Object { $_.FullName })
 node --test --test-concurrency=1 @tests
 if($LASTEXITCODE){throw 'Compatibility checks failed'}
 if($Browser){
   $env:DL_TEST_WORKSHEET='1'
   Push-Location frontend
   try {
     & ./node_modules/.bin/playwright.cmd test worksheet --reporter=line
     if($LASTEXITCODE){throw 'Worksheet browser checks failed'}
   } finally {Pop-Location; Remove-Item Env:DL_TEST_WORKSHEET}
 }
}finally{
 if($Render){
   docker exec $api cat /sys/fs/cgroup/memory.peak
   docker logs --tail 6 $api
   docker stop $api
 }
 if($service -and !$service.HasExited){Stop-Process -Id $service.Id}
 docker stop $pg $mysql
}
