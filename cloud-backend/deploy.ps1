# Stages the Java API only. Vercel continues using its current deployment.
param(
    [Parameter(Mandatory)][ValidatePattern('^[a-z][a-z0-9-]{4,28}[a-z0-9]$')][string]$Project,
    [Parameter(Mandatory)][ValidatePattern('^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$')][string]$Identity,
    [Parameter(Mandatory)][hashtable]$SecretVersions
)
$ErrorActionPreference='Stop'
if(-not $Identity.EndsWith("@$Project.iam.gserviceaccount.com")){throw 'Choose a runtime service account in the intended project.'}
if($env:CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE){throw 'Sign in as the intended operator first.'}
$required=@('DATABASE_URL','DL_GATEWAY_KEY','GMAIL_USER','GMAIL_APP_PASSWORD','DL_OTP_SECRET','DL_MYSQL_URL','BLOB_READ_WRITE_TOKEN')
foreach($name in $required){if(!$SecretVersions.ContainsKey($name)){throw "Missing $name secret version"}}
$bindings=foreach($name in $SecretVersions.Keys){
    if($name -cnotin $required -and $name -cne 'DL_MYSQL_CA_PEM' -and $name -cnotmatch '^DL_READER_[A-Z0-9_]{1,40}$'){throw 'Unexpected secret name'}
    if([string]$SecretVersions[$name] -notmatch '^[1-9][0-9]*$'){throw 'Use numeric Secret Manager versions'}
    "$name=$name`:$($SecretVersions[$name])"
}
$operator=gcloud.cmd auth list --filter=status:ACTIVE --format='value(account)'
if($LASTEXITCODE -or !$operator -or $operator -match 'gserviceaccount\.com$'){throw 'Use gcloud auth login with your Google account.'}
$billing=gcloud.cmd billing projects describe $Project --format='value(billingEnabled)'
if($LASTEXITCODE -or $billing -ne 'True'){throw 'Cloud billing is not linked.'}
Push-Location $PSScriptRoot
try {
    mvn.cmd -B -ntp clean package
    if($LASTEXITCODE){throw 'Cloud backend build failed'}
    $files=gcloud.cmd meta list-files-for-upload
    if($LASTEXITCODE -or !($files -match 'deletelens-cloud.jar$') -or ($files | Where-Object { $_ -notmatch '^(\.[\\/])?(Dockerfile|\.dockerignore|target[\\/]deletelens-cloud\.jar)$' })){throw 'Unexpected Cloud Build upload contents'}
    $options=@('run','deploy','deletelens-api',"--project=$Project","--account=$operator",'--source=.',
      '--region=asia-southeast1','--min-instances=0','--max-instances=2','--concurrency=8',
      '--cpu=1','--memory=2Gi','--no-cpu-throttling','--timeout=100','--allow-unauthenticated',
      "--service-account=$Identity","--set-secrets=$($bindings -join ',')",
      '--set-env-vars=DL_ORIGIN=https://deletelens.vercel.app,DL_MAIL_TRANSPORT=smtp')
    gcloud.cmd @options
    if($LASTEXITCODE){throw 'Cloud Run deployment failed'}
}finally{Pop-Location}
