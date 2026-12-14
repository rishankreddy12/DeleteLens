function Read-LensSecret([string]$file) {
  $secured=ConvertTo-SecureString (Get-Content -LiteralPath $file -Raw).Trim()
  return [System.Net.NetworkCredential]::new('', $secured).Password
}
function New-LensSecret([string]$file) {
  if(!(Test-Path -LiteralPath $file)){
    $bytes=New-Object byte[] 24
    $rng=[System.Security.Cryptography.RandomNumberGenerator]::Create()
    try{$rng.GetBytes($bytes)}finally{$rng.Dispose()}
    $plain=[Convert]::ToBase64String($bytes)
    ConvertFrom-SecureString (ConvertTo-SecureString $plain -AsPlainText -Force) | Set-Content -LiteralPath $file -Encoding ascii
  }
  return Read-LensSecret $file
}
function Start-LensDatabase([string]$path,[string]$log,[string]$port){
  $arguments='-D "'+$path+'" -l "'+$log+'" -o "-h 127.0.0.1 -p '+$port+' -c log_statement=none -c log_min_error_statement=panic" -w start'
  $ctl=Start-Process -FilePath 'C:\Program Files\PostgreSQL\18\bin\pg_ctl.exe' -ArgumentList $arguments -PassThru -WindowStyle Hidden
  if(!$ctl.WaitForExit(90000) -or $ctl.ExitCode -ne 0){throw "Database startup failed. See $log"}
}

