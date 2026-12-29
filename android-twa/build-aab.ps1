$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ScriptDir

if (-not $env:JAVA_HOME) {
  $BubblewrapJdk = Join-Path $HOME ".bubblewrap\jdk"
  if (Test-Path $BubblewrapJdk) {
    $Found = Get-ChildItem -Path $BubblewrapJdk -Directory -Recurse -Depth 3 | Where-Object { Test-Path (Join-Path $_.FullName "bin\java.exe") } | Select-Object -First 1
    if ($Found) { $env:JAVA_HOME = $Found.FullName }
  }
}

if (-not $env:JAVA_HOME) {
  throw "JAVA_HOME is not set. Please install JDK 17 and set JAVA_HOME."
}
$env:PATH = "$($env:JAVA_HOME)\bin;$($env:PATH)"

if (-not $env:ANDROID_HOME) {
  $Candidates = @(
    (Join-Path $HOME ".bubblewrap\android_sdk"),
    (Join-Path $env:LOCALAPPDATA "Android\Sdk")
  )
  foreach ($c in $Candidates) {
    if ($c -and (Test-Path $c)) { $env:ANDROID_HOME = $c; break }
  }
}
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME

if (-not $env:ANDROID_HOME -or -not (Test-Path $env:ANDROID_HOME)) {
  throw "ANDROID_HOME not found. Please install Android SDK 36."
}

if (-not $env:PICKGO_KEYSTORE_PATH) { $env:PICKGO_KEYSTORE_PATH = ".\android.keystore" }
if (-not $env:PICKGO_KEYSTORE_ALIAS) { $env:PICKGO_KEYSTORE_ALIAS = "android" }

$BackupFile = Join-Path $ScriptDir "KEYSTORE_BACKUP_DO_NOT_COMMIT.txt"
if (-not $env:PICKGO_KEYSTORE_PASSWORD -and (Test-Path $BackupFile)) {
  $Line = Get-Content $BackupFile | Where-Object { $_ -like "STORE_PASSWORD=*" } | Select-Object -First 1
  if ($Line) {
    $env:PICKGO_KEYSTORE_PASSWORD = $Line.Substring("STORE_PASSWORD=".Length)
  }
}

if (-not $env:PICKGO_KEYSTORE_PASSWORD) {
  $Secure = Read-Host "Enter keystore password for $($env:PICKGO_KEYSTORE_PATH)" -AsSecureString
  $BSTR = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
  try {
    $env:PICKGO_KEYSTORE_PASSWORD = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($BSTR)
  } finally {
    [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($BSTR)
  }
}

if (-not $env:PICKGO_KEY_PASSWORD) { $env:PICKGO_KEY_PASSWORD = $env:PICKGO_KEYSTORE_PASSWORD }

if (-not (Test-Path $env:PICKGO_KEYSTORE_PATH)) {
  throw "Keystore not found at $($env:PICKGO_KEYSTORE_PATH)"
}

.\gradlew.bat --no-daemon bundleRelease

$OutAab = Join-Path $ScriptDir "app\build\outputs\bundle\release\app-release.aab"
$FinalAab = Join-Path $ScriptDir "app-release-bundle.aab"
if (-not (Test-Path $OutAab)) {
  throw "Expected bundle not found at $OutAab"
}

Copy-Item -Path $OutAab -Destination $FinalAab -Force
$Item = Get-Item $FinalAab
Write-Host "=== Build succeeded ==="
Write-Host ("{0} ({1:N0} bytes)" -f $Item.FullName, $Item.Length)
& (Join-Path $env:JAVA_HOME "bin\jarsigner.exe") -verify $FinalAab
Write-Host "=== Upload Key SHA-256 ==="
& (Join-Path $env:JAVA_HOME "bin\keytool.exe") -list -v -keystore $env:PICKGO_KEYSTORE_PATH -alias $env:PICKGO_KEYSTORE_ALIAS -storepass $env:PICKGO_KEYSTORE_PASSWORD | Select-String "SHA256:"
