@echo off
rem Compila el frontend usando una carpeta temporal PROPIA (dentro del proyecto).
rem Evita: [vite:esbuild-transpile] remove ...\AppData\Local\Temp\esbuild-xxxx: Access is denied
cd /d "%~dp0"
if not exist ".tmp-build" mkdir ".tmp-build"
set "TEMP=%CD%\.tmp-build"
set "TMP=%CD%\.tmp-build"
echo Compilando con TEMP = %TEMP%
call npm run build
if errorlevel 1 (
  echo.
  echo El build fallo. Revisa el mensaje de arriba.
) else (
  echo.
  echo Listo. dist\ actualizado.
)
rem Limpiar la carpeta temporal (si algun archivo quedo bloqueado, se ignora)
rmdir /s /q ".tmp-build" 2>nul
pause
