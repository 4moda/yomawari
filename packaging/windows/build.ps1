param([switch]$IsolatedSmoke)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\..')
$env:YOMAWARI_NO_ENV_FILE = '1'

function Expand-VerifiedTool($Name, $Url, $Sha256) {
    $Tools = Join-Path (Get-Location) 'dist\windows-tools'
    New-Item -ItemType Directory -Path $Tools -Force | Out-Null
    $Zip = Join-Path $Tools "$Name.zip"
    if (-not (Test-Path -LiteralPath $Zip)) {
        Invoke-WebRequest -Uri $Url -OutFile $Zip
    }
    if ((Get-FileHash -LiteralPath $Zip -Algorithm SHA256).Hash -ne $Sha256) {
        throw "Checksum mismatch for $Name. Remove $Zip before retrying."
    }
    Expand-Archive -LiteralPath $Zip -DestinationPath (Join-Path $Tools $Name) -Force
}

if (Test-Path -LiteralPath 'dist\windows-payload') {
    throw 'Remove the generated dist/windows-payload staging folder before building again.'
}
# Pin the official platform archives, not a machine-wide compiler or Node installation.
Expand-VerifiedTool 'node' 'https://nodejs.org/dist/v26.14.0/node-v26.14.0-win-x64.zip' '3a86e25cddbf8d669289f91130c59ba6b0d4a0f4726a5a1d85f26ea50806920c'
Expand-VerifiedTool 'nsis' 'https://downloads.sourceforge.net/project/nsis/NSIS%203/3.13/nsis-3.13.zip' 'ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8'
mise exec -- yarn workspace '@yomawari/web' build
if ($LASTEXITCODE) { exit $LASTEXITCODE }
mise exec -- node packages/server/scripts/package-windows.mjs (Resolve-Path 'dist\windows-tools\node\node-v26.14.0-win-x64').Path
if ($LASTEXITCODE) { exit $LASTEXITCODE }
$Compiler = (Resolve-Path 'dist\windows-tools\nsis\nsis-3.13\makensis.exe').Path
$Flags = @()
if ($IsolatedSmoke) { $Flags += '/DISOLATED_SMOKE' }
& $Compiler @Flags 'packaging\windows\installer.nsi'
exit $LASTEXITCODE
