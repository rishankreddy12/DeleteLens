# Windows only. The user's browser handles Google authentication and consent.
param(
  [Parameter(Mandatory)][string]$Sender,
  [string]$ClientFile = (Join-Path $HOME 'Downloads/deletelens-gmail.json')
)
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Requires Windows DPAPI.' }
if ($Sender -notmatch '^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$') { throw 'Invalid sender' }
$client = (Get-Content -Raw -LiteralPath $ClientFile | ConvertFrom-Json).installed
if ($client.client_id -notmatch '^[\w-]+\.apps\.googleusercontent\.com$' -or !$client.client_secret) {
  throw 'Download a Desktop app OAuth client from Google Cloud.'
}
function Get-UrlSafeValue([byte[]]$Bytes) {
  [Convert]::ToBase64String($Bytes).TrimEnd('=').Replace('+','-').Replace('/','_')
}
function New-PrivateValue {
  $buf = New-Object byte[] 32
  $random = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $random.GetBytes($buf); Get-UrlSafeValue $buf } finally { $random.Dispose() }
}
$state = New-PrivateValue
$verifier = New-PrivateValue
$sha = [Security.Cryptography.SHA256]::Create()
try { $challenge = Get-UrlSafeValue ($sha.ComputeHash([Text.Encoding]::ASCII.GetBytes($verifier))) } finally { $sha.Dispose() }
$scope = 'https://www.googleapis.com/auth/gmail.send'
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
$listener.Start()
try {
  $redirect = "http://127.0.0.1:$($listener.LocalEndpoint.Port)/"
  $fields = @{
    client_id=$client.client_id; redirect_uri=$redirect; response_type='code'; scope=$scope
    state=$state; access_type='offline'; prompt='consent'; login_hint=$Sender
    code_challenge=$challenge; code_challenge_method='S256'
  }
  $query = ($fields.GetEnumerator() | ForEach-Object { $_.Key + '=' + [Uri]::EscapeDataString($_.Value) }) -join '&'
  Start-Process -FilePath "https://accounts.google.com/o/oauth2/v2/auth?$query"
  $pending = $listener.AcceptTcpClientAsync()
  if (!$pending.Wait(300000)) { throw 'Google consent timed out.' }
  $connection = $pending.Result
  try {
    $connection.ReceiveTimeout = 8000
    $stream = $connection.GetStream()
    $reader = [IO.StreamReader]::new($stream)
    $line = $reader.ReadLine()
    if ($line -notmatch '^GET /\?([^ ]+) HTTP/1\.[01]$') { throw 'Unexpected OAuth callback.' }
    $params = [Web.HttpUtility]::ParseQueryString($Matches[1])
    if ($params['state'] -cne $state -or !$params['code']) { throw 'Google authorization was not granted.' }
    $reply = "HTTP/1.1 200 OK`r`nContent-Type: text/plain`r`nCache-Control: no-store`r`nConnection: close`r`n`r`nDeleteLens received the Google response. You can close this tab."
    $data = [Text.Encoding]::ASCII.GetBytes($reply)
    $stream.Write($data,0,$data.Length)
  } finally { $connection.Dispose() }
} finally { $listener.Stop() }

try {
  $result = Invoke-RestMethod -Method Post -Uri 'https://oauth2.googleapis.com/token' -TimeoutSec 25 -MaximumRedirection 0 -Body @{
    grant_type='authorization_code'; code=$params['code']; client_id=$client.client_id
    client_secret=$client.client_secret; redirect_uri=$redirect; code_verifier=$verifier
  } -Verbose:$false
} catch { throw 'Google token exchange failed. Check the OAuth client and retry.' }
if (!$result.refresh_token -or $result.scope -ne $scope) { throw 'Missing send-only offline grant.' }
$folder = Join-Path $env:LOCALAPPDATA 'DeleteLens'
[void][IO.Directory]::CreateDirectory($folder)
$settings = @{
  GMAIL_USER=$Sender; GMAIL_CLIENT_ID=$client.client_id; GMAIL_CLIENT_SECRET=$client.client_secret
  GMAIL_REFRESH_TOKEN=$result.refresh_token
} | ConvertTo-Json -Compress
$protected = ConvertTo-SecureString -AsPlainText -Force -String $settings | ConvertFrom-SecureString
[IO.File]::WriteAllText((Join-Path $folder 'gmail.dpapi'),$protected)
Write-Output 'Google send-only authorization saved locally for this Windows account. No cloud settings were changed.'
