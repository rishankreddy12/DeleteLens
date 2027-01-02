# Package the exact JAR that passed verification. Never include an env file or working tree.
param([Parameter(Mandatory=$true)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$VerifiedSha256)
$ErrorActionPreference='Stop'
Push-Location $PSScriptRoot
try {
  $revision=git rev-parse HEAD
  if($LASTEXITCODE){throw 'Cannot identify the source revision'}
  $dirty=git status --porcelain -- . ../frontend/cloud ../frontend/package.json ../frontend/package-lock.json
  if($LASTEXITCODE -or $dirty){throw 'Commit the backend and shared engine changes before packaging'}
  $jar='target/deletelens-cloud.jar'
  if((Get-FileHash $jar -Algorithm SHA256).Hash -ne $VerifiedSha256){throw 'The JAR changed since verification'}
  $out="target/uppcoder-$($revision.Substring(0,12))"
  if((Test-Path $out) -or (Test-Path "$out.zip")){throw 'Release already exists'}
  New-Item $out -ItemType Directory | Out-Null
  Copy-Item $jar,uppcoder/start.sh,uppcoder/configure-mail.sh,uppcoder/jvm.options -Destination $out
  $dir=(Resolve-Path $out).Path
  [IO.File]::WriteAllText("$dir/REVISION","$revision`n",[Text.Encoding]::ASCII)
  $files=@('deletelens-cloud.jar','jvm.options','start.sh','configure-mail.sh','REVISION')
  $manifest=foreach($name in $files){
    $digest=(Get-FileHash "$dir/$name" -Algorithm SHA256).Hash.ToLowerInvariant()
    "$digest  $name"
  }
  [IO.File]::WriteAllText("$dir/SHA256SUMS",($manifest -join "`n")+"`n",[Text.Encoding]::ASCII)
  $paths=($files + 'SHA256SUMS') | ForEach-Object { "$dir/$_" }
  Compress-Archive -LiteralPath $paths -DestinationPath "$out.zip" -CompressionLevel Fastest
  Get-FileHash "$out.zip" -Algorithm SHA256 | Format-List
} finally {
  Pop-Location
}
