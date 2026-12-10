# Reconstruit le bundle mobile, synchronise Capacitor, compile l'APK debug, l'installe et relance l'app sur l'emulateur.
$ErrorActionPreference = "Continue"
$repo = "C:\Users\Parents Serri\Desktop\TCG_Analyzer\nouvelle version\TCG_Quant_V12"
$py = "C:\Users\Parents Serri\AppData\Local\Python\pythoncore-3.15-64\python.exe"
$adb = "C:\Users\Parents Serri\AppData\Local\Android\Sdk\platform-tools\adb.exe"
$env:JAVA_HOME = "C:\Users\Parents Serri\.jdks\temurin-17"
Set-Location "$repo\mobile_store"
& $py -B build_mobile_www.py | Select-Object -Last 1
npx.cmd cap sync android 2>&1 | Select-Object -Last 1
Set-Location android
cmd /c "gradlew.bat assembleDebug -q 2>&1" | Select-String -Pattern "error|FAILED|BUILD" | Select-Object -First 8
& $adb -s emulator-5554 install -r "app\build\outputs\apk\debug\app-debug.apk" 2>&1 | Select-Object -Last 1
& $adb -s emulator-5554 shell "am force-stop app.tcgquant.classeur"
& $adb -s emulator-5554 shell "am start -n app.tcgquant.classeur/.MainActivity" | Out-Null
Start-Sleep -Seconds 12
