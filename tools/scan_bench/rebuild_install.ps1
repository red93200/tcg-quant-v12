# Reconstruit le bundle mobile, synchronise Capacitor, compile l'APK debug, l'installe et relance l'app sur l'emulateur.
# Durci : garde emulateur, timeouts sur chaque etape externe (jobs), verification APK fraiche + "Success" install,
# sortie non nulle en cas d'echec (appelable en chaine).
$ErrorActionPreference = "Continue"
$repo = "C:\Users\Parents Serri\Desktop\TCG_Analyzer\nouvelle version\TCG_Quant_V12"
$py = "C:\Users\Parents Serri\AppData\Local\Python\pythoncore-3.15-64\python.exe"
$adb = "C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe"
$apkRel = "app\build\outputs\apk\debug\app-debug.apk"
$device = "emulator-5554"
$pkg = "app.tcgquant.classeur"
$env:JAVA_HOME = "C:\Users\Parents Serri\.jdks\temurin-17"

# Execute une etape dans un job borne en temps (un runspace separe : les args sont passes explicitement).
function Invoke-Step($mode, $stepArgs, $timeoutSec, $label) {
  $job = Start-Job -ScriptBlock {
    param($mode, $argv, $adb, $device, $py, $wd, $wdA)
    switch ($mode) {
      'adb'    { & $adb -s $device @argv }
      'gradle' { Set-Location $wdA; & cmd /c "gradlew.bat --no-daemon assembleDebug" 2>&1; Write-Output "GRADLE_EXIT=$LASTEXITCODE" }
      'www'    { Set-Location $wd; & $py -B build_mobile_www.py }
      'sync'   { Set-Location $wd; & npx.cmd cap sync android }
    }
  } -ArgumentList ($mode, $stepArgs, $adb, $device, $py, "$repo\mobile_store", "$repo\mobile_store\android")
  if (Wait-Job $job -Timeout $timeoutSec) {
    $out = Receive-Job $job
    Remove-Job $job -Force
    return $out
  }
  Stop-Job $job; Remove-Job $job -Force
  Write-Output "ECHEC $label : timeout ${timeoutSec}s"
  exit 1
}

# 0. Garde emulateur : l'appareil doit repondre avant de gaspiller un build.
$state = Invoke-Step 'adb' @('get-state') 15 "adb get-state"
if (($state | Out-String) -notmatch 'device') {
  Write-Output "Emulateur absent/offline -> tentative de reconnexion adb..."
  Invoke-Step 'adb' @('kill-server') 15 "adb kill-server" | Out-Null
  Invoke-Step 'adb' @('start-server') 15 "adb start-server" | Out-Null
  Start-Sleep -Seconds 3
  $state = Invoke-Step 'adb' @('get-state') 20 "adb get-state (retry)"
  if (($state | Out-String) -notmatch 'device') {
    Write-Output "ECHEC : $device injoignable (etat: $($state | Out-String).Trim()). Cold-boot l'emulateur puis relance."
    exit 1
  }
}
Write-Output "OK emulateur $device en ligne"

# 1. Bundle web -> www
Invoke-Step 'www' @() 300 "build_mobile_www" | Select-Object -Last 1

# 2. Capacitor sync
Invoke-Step 'sync' @() 180 "cap sync" | Select-Object -Last 1

# 3. Gradle assembleDebug (--no-daemon : le daemon gardait la pipe ouverte et gelait le script)
$apk = "$repo\mobile_store\android\$apkRel"
$apkBefore = (Get-Item $apk -ErrorAction SilentlyContinue).LastWriteTime
$buildOut = Invoke-Step 'gradle' @() 600 "gradle assembleDebug"
$buildOut | Select-String -Pattern "error|FAILED|BUILD" -CaseSensitive | Select-Object -First 8
$gradleExit = ($buildOut | Select-String -Pattern "GRADLE_EXIT=(\d+)").Matches.Groups[1].Value
if ($gradleExit -ne "0") { Write-Output "ECHEC gradle assembleDebug (exit $gradleExit)"; exit 1 }

# 4. Refus d'installer un APK perime (gradle OK mais artefact non regenere)
$apkInfo = Get-Item $apk -ErrorAction SilentlyContinue
if (-not $apkInfo) { Write-Output "ECHEC : APK absent $apk"; exit 1 }
if ($apkInfo.LastWriteTime -eq $apkBefore -or $apkInfo.LastWriteTime -lt (Get-Date).AddMinutes(-15)) {
  Write-Output "ECHEC : APK non regenere (mtime $($apkInfo.LastWriteTime))"; exit 1
}
Write-Output "OK APK frais $($apkInfo.LastWriteTime.ToString('HH:mm:ss')) ($([math]::Round($apkInfo.Length/1MB,1)) Mo)"

# 5. Install (timeout borne : adb install gela quand le device etait degrade)
$installOut = Invoke-Step 'adb' @('install','-r',$apk) 240 "adb install"
$installOut | Select-Object -Last 2
if (($installOut | Out-String) -notmatch 'Success') { Write-Output "ECHEC adb install"; exit 1 }

# 6. Relance propre + verification que le process tourne
Invoke-Step 'adb' @('shell','am force-stop',"$pkg") 20 "am force-stop" | Out-Null
Invoke-Step 'adb' @('shell',"am start -n $pkg/.MainActivity") 20 "am start" | Out-Null
Start-Sleep -Seconds 6
$appPid = (Invoke-Step 'adb' @('shell',"pidof $pkg") 15 "pidof") | Out-String
if ($appPid.Trim()) { Write-Output "OK app relancee (pid $($appPid.Trim()))" } else { Write-Output "ATTENTE app : pas de pid apres demarrage" }
Write-Output "TERMINE OK"
exit 0
