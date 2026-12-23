# Compila el frontend usando una carpeta temporal PROPIA (dentro del proyecto).
#
# Sirve cuando `npm run build` falla con:
#   error during build: [vite:esbuild-transpile] remove
#   C:\Users\...\AppData\Local\Temp\esbuild-xxxx: Access is denied.
#
# Esa carpeta %TEMP% del usuario a veces queda bloqueada (antivirus, archivos
# que esbuild no pudo borrar, otro programa). apuntando TEMP/TMP al proyecto,
# esbuild escribe y borra dentro del proyecto y el build anda.
#
# Uso (desde la raíz del proyecto):
#   .\build-proyecto.ps1

$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $MyInvocation.MyCommand.Path
$tmp = Join-Path $raiz '.tmp-build'

New-Item -ItemType Directory -Force -Path $tmp | Out-Null
$env:TEMP = $tmp
$env:TMP  = $tmp

Push-Location $raiz
try {
    Write-Host "Compilando con TEMP = $tmp" -ForegroundColor Cyan
    npm run build
    Write-Host "`nListo. dist\ actualizado:" -ForegroundColor Green
    Get-ChildItem (Join-Path $raiz 'dist\index.html') | Select-Object FullName, LastWriteTime | Format-Table -AutoSize
} finally {
    Pop-Location
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}
