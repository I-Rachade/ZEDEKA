@echo off
rem Double-clic : installe le serveur local Zedeka. Windows demande l'accès administrateur (répondre Oui).
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0installer-windows.ps1"
echo.
pause
