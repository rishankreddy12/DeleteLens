param([switch]$Render,[switch]$Browser,[switch]$Spark,[switch]$Smtp)
$ErrorActionPreference='Stop'
if($Spark -and $Render){throw 'Choose one container profile'}
$container = $Render -or $Spark
if($Smtp -and $container){throw 'The TLS SMTP fixture requires the local JVM'}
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
$env:GMAIL_APP_PASSWORD=''
$env:DL_MAIL_TRANSPORT='gmail-api'
$javaArgs=@('-Dserver.address=127.0.0.1')
if($Smtp){
  $env:DL_MAIL_TRANSPORT='smtp'
  $env:GMAIL_SMTP_PORT='465'
  $env:DL_TEST_SMTP_CERT=".local/spring-$run/smtp.p12"
  keytool.exe -genkeypair -alias localhost -keystore $env:DL_TEST_SMTP_CERT -storetype PKCS12 -storepass fixture -keyalg RSA -keysize 2048 -validity 1 -dname CN=localhost -ext SAN=IP:127.0.0.1
  if($LASTEXITCODE){throw 'Cannot create the loopback server certificate'}
  $javaArgs+=@("-Djavax.net.ssl.trustStore=$env:DL_TEST_SMTP_CERT",'-Djavax.net.ssl.trustStorePassword=fixture')
}
$env:BLOB_READ_WRITE_TOKEN=''
if($env:K_SERVICE -or $env:VERCEL){throw 'Local tests only'}
try{
 $ports=@()
 if($container){$ports=@('-p','127.0.0.1:55306:3306','-p','127.0.0.1:18189:18189')}
 docker run --pull never --rm -d --name $pg -e POSTGRES_PASSWORD -e POSTGRES_DB=playground -p 127.0.0.1:55481:5432 @ports postgres:16-alpine
 if($LASTEXITCODE){throw 'Cannot start isolated PostgreSQL'}
 $net=@('-p','127.0.0.1:55306:3306')
 if($container){$net=@('--network',"container:$pg")}
 docker run --pull never --rm -d --name $mysql -e MYSQL_PASSWORD -e MYSQL_ROOT_PASSWORD -e MYSQL_DATABASE=playground -e MYSQL_USER=lens @net mysql:8.4
 if($LASTEXITCODE){throw 'Cannot start isolated MySQL'}
 if($container){
   $image='deletelens-spring:render'
   $resources=@('--memory=512m','--memory-swap=512m','--cpus=0.5','-e','PORT')
   if($Spark){
     $image='deletelens-spring:spark'
     $options=(Resolve-Path cloud-backend/uppcoder/jvm.options).Path
     $resources=@('--memory=1g','--memory-swap=1g','--cpus=1','-e',"APP_PORT=$env:PORT",
       '--mount',"type=bind,source=$options,target=/app/jvm.options,readonly",
       '-e','JDK_JAVA_OPTIONS=@/app/jvm.options')
   }
   docker run --pull never --rm -d --name $api --network "container:$pg" @resources -e DL_INTEGRATION_TEST -e DL_GATEWAY_KEY -e DL_ORIGIN -e DL_OTP_SECRET -e GMAIL_USER -e GMAIL_CLIENT_ID -e GMAIL_CLIENT_SECRET -e GMAIL_REFRESH_TOKEN -e "DATABASE_URL=$($env:DATABASE_URL.Replace(':55481/',':5432/'))" -e "DL_MYSQL_URL=$($env:DL_MYSQL_URL.Replace(':55306/',':3306/'))" -e DL_TEST_SQLITE_DIR=/fixture --mount "type=bind,source=$env:DL_TEST_SQLITE_DIR,target=/fixture" $image
   if($LASTEXITCODE){throw 'Container startup failed'}
 }else{
   $service=Start-Process -WindowStyle Hidden -FilePath java.exe -ArgumentList ($javaArgs+@('-jar','cloud-backend/target/deletelens-cloud.jar')) -PassThru -RedirectStandardOutput '.local/service.log' -RedirectStandardError '.local/errors.log'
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
 $tests = @(Get-ChildItem cloud-backend/tests/*.test.mjs,frontend/cloud-tests/*.test.mjs | Where-Object { !$container -or $_.Name -ne 'gmail.test.mjs' } | ForEach-Object { $_.FullName })
 node --test --test-concurrency=1 @tests
 if($LASTEXITCODE){throw 'Compatibility checks failed'}
 $probe="$env:DL_ORIGIN/readyz?deep=true"
 try { Invoke-RestMethod -Uri $probe | Out-Null; throw 'Unprotected storage check' }
 catch { if([int]$_.Exception.Response.StatusCode -ne 403){throw} }
 $state=Invoke-RestMethod -Uri $probe -Headers @{'X-DL-Gateway'=$env:DL_GATEWAY_KEY}
 if($state.status -ne 'verified' -or !$state.storage.PostgreSQL -or !$state.storage.SQLite -or !$state.storage.MySQL){throw 'Storage verification failed'}
 Write-Output 'Authenticated storage probes passed'
 if($Spark){
   function Read-ContainerCpuMicros {
     $usage=docker exec $api cat /sys/fs/cgroup/cpu.stat | Select-String '^usage_usec '
     if(!$usage){throw 'Expected Linux cgroup v2 CPU counters'}
     [long](($usage.Line -split ' ')[1])
   }
   $before=Read-ContainerCpuMicros
   node cloud-backend/tests/restart.mjs seed
   if($LASTEXITCODE){throw 'Restart fixture failed'}
   $after=Read-ContainerCpuMicros
   Write-Output "CPU seconds for workspace setup, concurrent login and preview: $(($after-$before)/1000000)"
   Write-Output "Total service CPU seconds before restart: $($after/1000000)"
   Write-Output "Peak service memory in bytes before restart:"
   docker exec $api cat /sys/fs/cgroup/memory.peak
   docker restart $api
   if($LASTEXITCODE){throw 'Restart failed'}
   for($i=0;$i -lt 60;$i++){
     try{if((Invoke-RestMethod "$env:DL_ORIGIN/api/health").status -eq 'up'){break}}catch{}
     Start-Sleep -Seconds 1
   }
   if($i -eq 60){throw 'Restart readiness timed out'}
   node cloud-backend/tests/restart.mjs verify
   if($LASTEXITCODE){throw 'Post-restart data checks failed'}
 }
 if($Browser){
   $env:DL_TEST_WORKSHEET='1'
   Push-Location frontend
   try {
     & ./node_modules/.bin/playwright.cmd test worksheet --reporter=line
     if($LASTEXITCODE){throw 'Worksheet browser checks failed'}
   } finally {Pop-Location; Remove-Item Env:DL_TEST_WORKSHEET}
 }
}finally{
 if($container){
   docker exec $api cat /sys/fs/cgroup/memory.peak
   docker logs --tail 6 $api
   docker stop $api
 }
 if($service -and !$service.HasExited){Stop-Process -Id $service.Id}
 docker stop $pg $mysql
}
