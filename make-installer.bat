@echo off
setlocal
pushd "%~dp0"
set "OUT=Ned-0.6.1-rebuild2-win-x64.exe"
set "EXPECTED_SHA=45ec48eadb44fe75f55e5c657ddff01fdfe804da155c4fe53dcd000c7a681e04"
echo.
echo Building %OUT% from 17 split parts...
if not exist "Ned-0.6.1-rebuild2-win-x64.exe.part01" (
  echo [ERROR] Missing part file: Ned-0.6.1-rebuild2-win-x64.exe.part01
  pause
  exit /b 1
)
if not exist "Ned-0.6.1-rebuild2-win-x64.exe.part02" (
  echo [ERROR] Missing part file: Ned-0.6.1-rebuild2-win-x64.exe.part02
  pause
  exit /b 1
)
if not exist "Ned-0.6.1-rebuild2-win-x64.exe.part03" (
  echo [ERROR] Missing part file: Ned-0.6.1-rebuild2-win-x64.exe.part03
  pause
  exit /b 1
)
if not exist "Ned-0.6.1-rebuild2-win-x64.exe.part04" (
  echo [ERROR] Missing part file: Ned-0.6.1-rebuild2-win-x64.exe.part04
  pause
  exit /b 1
)
if not exist "Ned-0.6.1-rebuild2-win-x64.exe.part05" (
  echo [ERROR] Missing part file: Ned-0.6.1-rebuild2-win-x64.exe.part05
  pause
  exit /b 1
)
if not exist "Ned-0.6.1-rebuild2-win-x64.exe.part06" (
  echo [ERROR] Missing part file: Ned-0.6.1-rebuild2-win-x64.exe.part06
  pause
  exit /b 1
)
if not exist "Ned-0.6.1-rebuild2-win-x64.exe.part07" (
  echo [ERROR] Missing part file: Ned-0.6.1-rebuild2-win-x64.exe.part07
  pause
  exit /b 1
)
if not exist "Ned-0.6.1-rebuild2-win-x64.exe.part08" (
  echo [ERROR] Missing part file: Ned-0.6.1-rebuild2-win-x64.exe.part08
  pause
  exit /b 1
)
if not exist "Ned-0.6.1-rebuild2-win-x64.exe.part09" (
  echo [ERROR] Missing part file: Ned-0.6.1-rebuild2-win-x64.exe.part09
  pause
  exit /b 1
)
if not exist "Ned-0.6.1-rebuild2-win-x64.exe.part10" (
  echo [ERROR] Missing part file: Ned-0.6.1-rebuild2-win-x64.exe.part10
  pause
  exit /b 1
)
if not exist "Ned-0.6.1-rebuild2-win-x64.exe.part11" (
  echo [ERROR] Missing part file: Ned-0.6.1-rebuild2-win-x64.exe.part11
  pause
  exit /b 1
)
if not exist "Ned-0.6.1-rebuild2-win-x64.exe.part12" (
  echo [ERROR] Missing part file: Ned-0.6.1-rebuild2-win-x64.exe.part12
  pause
  exit /b 1
)
if not exist "Ned-0.6.1-rebuild2-win-x64.exe.part13" (
  echo [ERROR] Missing part file: Ned-0.6.1-rebuild2-win-x64.exe.part13
  pause
  exit /b 1
)
if not exist "Ned-0.6.1-rebuild2-win-x64.exe.part14" (
  echo [ERROR] Missing part file: Ned-0.6.1-rebuild2-win-x64.exe.part14
  pause
  exit /b 1
)
if not exist "Ned-0.6.1-rebuild2-win-x64.exe.part15" (
  echo [ERROR] Missing part file: Ned-0.6.1-rebuild2-win-x64.exe.part15
  pause
  exit /b 1
)
if not exist "Ned-0.6.1-rebuild2-win-x64.exe.part16" (
  echo [ERROR] Missing part file: Ned-0.6.1-rebuild2-win-x64.exe.part16
  pause
  exit /b 1
)
if not exist "Ned-0.6.1-rebuild2-win-x64.exe.part17" (
  echo [ERROR] Missing part file: Ned-0.6.1-rebuild2-win-x64.exe.part17
  pause
  exit /b 1
)
if exist "%OUT%" del /f /q "%OUT%"
copy /b "Ned-0.6.1-rebuild2-win-x64.exe.part01"+"Ned-0.6.1-rebuild2-win-x64.exe.part02"+"Ned-0.6.1-rebuild2-win-x64.exe.part03"+"Ned-0.6.1-rebuild2-win-x64.exe.part04"+"Ned-0.6.1-rebuild2-win-x64.exe.part05"+"Ned-0.6.1-rebuild2-win-x64.exe.part06"+"Ned-0.6.1-rebuild2-win-x64.exe.part07"+"Ned-0.6.1-rebuild2-win-x64.exe.part08"+"Ned-0.6.1-rebuild2-win-x64.exe.part09"+"Ned-0.6.1-rebuild2-win-x64.exe.part10"+"Ned-0.6.1-rebuild2-win-x64.exe.part11"+"Ned-0.6.1-rebuild2-win-x64.exe.part12"+"Ned-0.6.1-rebuild2-win-x64.exe.part13"+"Ned-0.6.1-rebuild2-win-x64.exe.part14"+"Ned-0.6.1-rebuild2-win-x64.exe.part15"+"Ned-0.6.1-rebuild2-win-x64.exe.part16"+"Ned-0.6.1-rebuild2-win-x64.exe.part17" "%OUT%" >nul
if errorlevel 1 (
  echo [ERROR] Failed to combine split parts.
  pause
  exit /b 1
)
echo Verifying SHA-256...
set "ACTUAL_SHA="
for /f "skip=1 delims=" %%H in ('certutil -hashfile "%OUT%" SHA256') do (
  if not defined ACTUAL_SHA set "ACTUAL_SHA=%%H"
)
set "ACTUAL_SHA=%ACTUAL_SHA: =%"
if /i not "%ACTUAL_SHA%"=="%EXPECTED_SHA%" (
  echo [ERROR] SHA-256 mismatch!
  echo   Expected: %EXPECTED_SHA%
  echo   Actual  : %ACTUAL_SHA%
  del /f /q "%OUT%"
  pause
  exit /b 1
)
echo.
echo [OK] %OUT% created and SHA-256 verified.
echo SHA-256: %ACTUAL_SHA%
echo You can now run %OUT% to install or upgrade Ned.
echo.
popd
pause
exit /b 0
