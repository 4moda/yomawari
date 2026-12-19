[CmdletBinding()]
param(
    [ValidatePattern('^43[0-9]{2,3}$')]
    [int]$Port = 43101
)
$ErrorActionPreference = 'Stop'
$Installer = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../dist/yomawari-windows-x64-smoke.exe')).ProviderPath
$Unsigned = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../../dist/yomawari-windows-x64-unsigned.exe')).ProviderPath
$Version = (Get-Content -Raw (Join-Path $PSScriptRoot '../../package.json') | ConvertFrom-Json).version
if ((Get-Item -LiteralPath $Unsigned).Length -eq 0) { throw 'Normal Setup is empty.' }
if (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue) {
    throw "Smoke port $Port is already in use; choose another test port."
}

function Invoke-SetupProcess($FileName, $Arguments) {
    $Child = Start-Process -WindowStyle Hidden -FilePath $FileName -ArgumentList $Arguments -PassThru
    try {
        if (-not $Child.WaitForExit(60000)) { throw 'Setup process exceeded its 60-second limit.' }
        if ($Child.ExitCode -ne 0) { throw "Setup process failed (exit $($Child.ExitCode))." }
    } finally {
        if (-not $Child.HasExited) { $Child.Kill($true); $Child.WaitForExit() }
        $Child.Dispose()
    }
}

$Scratch = [IO.Directory]::CreateTempSubdirectory('yomawari-installer-').FullName
$App = Join-Path $Scratch 'installed app'
$Data = Join-Path $Scratch 'test profile'
$BaseUrl = "http://127.0.0.1:$Port"
$SavedPath = $env:PATH
try {
    $env:PATH = "$env:SystemRoot\System32;$env:SystemRoot"
    if (Get-Command node, yarn, git -ErrorAction SilentlyContinue) {
        throw 'A developer tool is still on PATH.'
    }

    # NSIS treats the last /D= argument as the path verbatim (including spaces).
    Invoke-SetupProcess $Installer @('/S', "/D=$App")
    $Payload = Join-Path $App 'payload'
    $Stdout = Join-Path $Scratch 'server.stdout'
    $Stderr = Join-Path $Scratch 'server.stderr'
    $StartArgs = @{
        FilePath = (Join-Path $Payload 'node.exe')
        ArgumentList = @('launch.mjs', '--smoke', ('"{0}"' -f $Data), $Port)
        WorkingDirectory = $Payload
        RedirectStandardOutput = $Stdout
        RedirectStandardError = $Stderr
    }
    $Server = Start-Process -WindowStyle Hidden -PassThru @StartArgs
    try {
        $Health = $null
        for ($Attempt = 0; $Attempt -lt 40 -and -not $Server.HasExited; $Attempt++) {
            try {
                # Verify the health request goes to our process, not an unrelated listener.
                if (-not (Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $Port -State Listen -OwningProcess $Server.Id -ErrorAction SilentlyContinue)) {
                    Start-Sleep -Milliseconds 250
                    continue
                }
                $Health = Invoke-RestMethod "$BaseUrl/api/health" -NoProxy -TimeoutSec 2
                break
            } catch { Start-Sleep -Milliseconds 250 }
        }
        if ($Server.HasExited -or $Health.status -ne 'ok' -or $Health.version -ne $Version) {
            Get-Content -LiteralPath $Stdout, $Stderr
            throw 'The installed runtime did not return the expected health response.'
        }

        $HomePage = Invoke-WebRequest "$BaseUrl/" -NoProxy -TimeoutSec 10
        $ScriptAsset = [regex]::Match($HomePage.Content, '/assets/[^"\s]+\.js').Value
        if ($HomePage.StatusCode -ne 200 -or -not $ScriptAsset) {
            throw 'The installed UI did not return its HTML and bundle reference.'
        }
        foreach ($Path in @($ScriptAsset, '/data/universe.json', '/data/ships.json')) {
            $Content = Invoke-WebRequest "$BaseUrl$Path" -NoProxy -TimeoutSec 10
            if ($Content.StatusCode -ne 200 -or $Content.RawContentLength -eq 0) {
                throw "The installed UI asset $Path is missing or empty."
            }
        }
        $Settings = Join-Path $Data 'local.env'
        Add-Content -LiteralPath $Settings '# installer CI fixture'
        $SettingsHash = (Get-FileHash -LiteralPath $Settings).Hash
        $Db = Join-Path $Data 'yomawari.sqlite'
        if (-not (Test-Path -LiteralPath $Db)) { throw 'The installed runtime did not create its database.' }
        Write-Output 'Installed runtime: health, HTML, JavaScript and map data verified.'
    } finally {
        if (-not $Server.HasExited) { $Server.Kill($true); $Server.WaitForExit() }
        $Server.Dispose()
    }

    $DbHash = (Get-FileHash -LiteralPath $Db).Hash
    # Run a copy synchronously: _?= suppresses NSIS's own temporary relaunch.
    $Uninstall = Join-Path $Scratch 'remove-test.exe'
    Copy-Item -LiteralPath (Join-Path $App 'uninstall.exe') -Destination $Uninstall
    Invoke-SetupProcess $Uninstall @('/S', "_?=$App")
    if ((Test-Path -LiteralPath $Payload) -or
        (Get-FileHash -LiteralPath $Settings).Hash -ne $SettingsHash -or
        (Get-FileHash -LiteralPath $Db).Hash -ne $DbHash) {
        throw 'Uninstall left application files or changed test data.'
    }
    Write-Output 'Uninstall: application removed; isolated settings and database retained.'
} finally {
    $env:PATH = $SavedPath
    if ((Resolve-Path -LiteralPath $Scratch).ProviderPath -eq $Scratch) {
        Remove-Item -LiteralPath $Scratch -Recurse -Force
    }
}
