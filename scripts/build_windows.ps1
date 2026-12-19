param(
    [switch]$DemoOnly
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$BuildDir = Join-Path $Root "packaging\build\windows"
$DistDir = Join-Path $Root "packaging\dist\windows"

New-Item -ItemType Directory -Force -Path $BuildDir, $DistDir | Out-Null

python -m PyInstaller --noconfirm --clean `
    --distpath $BuildDir `
    --workpath (Join-Path $Root "packaging\build\pyi-work") `
    (Join-Path $Root "packaging\windows\ds4deck.spec")

$ZipPath = Join-Path $DistDir "ds4deck-0.4.0-win64.zip"
if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }
Compress-Archive -Path (Join-Path $BuildDir "ds4deck\*") -DestinationPath $ZipPath

$Iscc = Get-Command iscc -ErrorAction SilentlyContinue
if ($Iscc) {
    & $Iscc.Source (Join-Path $Root "packaging\windows\ds4deck.iss")
} else {
    Write-Host "Inno Setup (iscc) not found; built portable zip at $ZipPath"
}
