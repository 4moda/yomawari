param([switch]$IsolatedSmoke, [switch]$IncludeSmoke)
if ($IsolatedSmoke -and $IncludeSmoke) { throw 'Use only one smoke build switch.' }
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..\..')
$env:YOMAWARI_NO_ENV_FILE = '1'

if (Test-Path -LiteralPath 'dist\windows-payload') {
    throw 'Remove the generated dist/windows-payload staging folder before building again.'
}
$Tools = Join-Path (Get-Location) 'dist\windows-tools'
New-Item -ItemType Directory -Path $Tools -Force | Out-Null
$Tools = (Resolve-Path -LiteralPath $Tools).ProviderPath
$Expansion = Join-Path $Tools ([guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $Expansion | Out-Null

function Expand-VerifiedTool($Name, $Url, $Sha256) {
    $Zip = Join-Path $Tools "$Name.zip"
    $Archive = $Zip
    if (-not (Test-Path -LiteralPath $Zip)) {
        # SourceForge can return a landing page to Invoke-WebRequest rather than the archive.
        $Archive = Join-Path $Expansion "$Name.zip"
        $Curl = Join-Path $env:SystemRoot 'System32\curl.exe'
        & $Curl --fail --location --silent --show-error --retry 3 --max-time 120 $Url --output $Archive
        if ($LASTEXITCODE) { throw "Download failed for $Name." }
    }
    if ((Get-FileHash -LiteralPath $Archive -Algorithm SHA256).Hash -ne $Sha256) {
        throw "Checksum mismatch for $Name archive: $Archive"
    }
    if ($Archive -ne $Zip) { Move-Item -LiteralPath $Archive -Destination $Zip }
    Expand-Archive -LiteralPath $Zip -DestinationPath (Join-Path $Expansion $Name)
}

try {
    # Cache only the official checksummed archives; never reuse extracted files.
    Expand-VerifiedTool 'node' 'https://nodejs.org/dist/v26.14.0/node-v26.14.0-win-x64.zip' '3a86e25cddbf8d669289f91130c59ba6b0d4a0f4726a5a1d85f26ea50806920c'
    Expand-VerifiedTool 'nsis' 'https://downloads.sourceforge.net/project/nsis/NSIS%203/3.13/nsis-3.13.zip' 'ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8'
    mise exec -- yarn workspace '@yomawari/web' build:desktop
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    mise exec -- node packages/server/scripts/package-windows.mjs (Join-Path $Expansion 'node\node-v26.14.0-win-x64')
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    $Compiler = Join-Path $Expansion 'nsis\nsis-3.13\makensis.exe'
    if (-not $IsolatedSmoke) {
        & $Compiler 'packaging\windows\installer.nsi'
        if ($LASTEXITCODE) { exit $LASTEXITCODE }
    }
    if ($IsolatedSmoke -or $IncludeSmoke) {
        & $Compiler /DISOLATED_SMOKE 'packaging\windows\installer.nsi'
        if ($LASTEXITCODE) { exit $LASTEXITCODE }
    }
} finally {
    if ((Resolve-Path -LiteralPath $Expansion).ProviderPath -eq $Expansion) {
        Remove-Item -LiteralPath $Expansion -Recurse -Force
    }
}
