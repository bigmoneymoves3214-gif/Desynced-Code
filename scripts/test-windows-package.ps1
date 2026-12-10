$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'Run this package smoke test on Windows.' }
$projectRoot = Split-Path $PSScriptRoot -Parent
$installer = @(Get-ChildItem (Join-Path $projectRoot 'src-tauri/target/release/bundle/nsis/*-setup.exe'))
if ($installer.Count -ne 1) { throw 'Expected exactly one Windows NSIS installer.' }
$testRoot = Join-Path ([IO.Path]::GetTempPath()) ('desynced-package-' + [guid]::NewGuid().ToString('N'))
$installRoot = Join-Path $testRoot 'Installed'
$app = $null
$oldAppData = $env:APPDATA
$oldLocalAppData = $env:LOCALAPPDATA
$knownRoaming = [Environment]::GetFolderPath([Environment+SpecialFolder]::ApplicationData)
$fixtureLink = $null
try {
    New-Item -ItemType Directory -Force $testRoot | Out-Null
    # NSIS requires /D to be the final argument, without wrapping the path in quotes.
    $setup = Start-Process -FilePath $installer[0].FullName -ArgumentList @('/S', ('/D=' + $installRoot)) -Wait -PassThru
    if ($setup.ExitCode -ne 0) { throw ('Installer exited with ' + $setup.ExitCode) }
    $exe = Join-Path $installRoot 'desynced.exe'
    $resources = Join-Path $installRoot 'resources/uc'
    foreach ($relative in @('node.exe', 'server.mjs', 'LICENSE-Node', 'LICENSE-uc-forum-mcp', 'THIRD-PARTY-NOTICES.txt', 'node_modules/playwright/package.json', 'node_modules/playwright-core/package.json')) {
        if (-not (Test-Path -LiteralPath (Join-Path $resources $relative))) { throw ('Installed resource missing: ' + $relative) }
    }
    $runtime = Join-Path $resources 'node.exe'
    $version = & $runtime --version
    if ($LASTEXITCODE -ne 0 -or $version -notmatch '^v24\.') { throw 'Installed standalone Node 24 runtime failed.' }
    # Isolate app state from the runner profile. Do not invoke computer input or Hyper-V.
    $env:APPDATA = Join-Path $testRoot 'AppData/Roaming'
    $env:LOCALAPPDATA = Join-Path $testRoot 'AppData/Local'
    New-Item -ItemType Directory -Force $env:APPDATA, $env:LOCALAPPDATA | Out-Null
    # Tauri resolves Roaming AppData through the Windows Known Folder API.
    # Redirect only a new app directory. Never open or replace an existing profile.
    $fixtureProfile = Join-Path $env:APPDATA 'dev.desynced.agent'
    $knownProfile = Join-Path $knownRoaming 'dev.desynced.agent'
    New-Item -ItemType Directory -Path $fixtureProfile | Out-Null
    if ($knownProfile -ne $fixtureProfile) {
        if (Test-Path -LiteralPath $knownProfile) { throw 'Run the installed-window fixture in a clean Windows user profile.' }
        New-Item -ItemType Junction -Path $knownProfile -Target $fixtureProfile | Out-Null
        $fixtureLink = $knownProfile
    }
    python (Join-Path $PSScriptRoot 'test-mini-window.py') seed $fixtureProfile
    if ($LASTEXITCODE -ne 0) { throw 'Could not seed the isolated Mini preferences.' }
    $app = Start-Process -FilePath $exe -PassThru
    $deadline = [DateTime]::UtcNow.AddSeconds(30)
    do {
        Start-Sleep -Milliseconds 500
        $app.Refresh()
        if ($app.HasExited) { throw ('Installed app exited during startup: ' + $app.ExitCode) }
    } while ($app.MainWindowHandle -eq [IntPtr]::Zero -and [DateTime]::UtcNow -lt $deadline)
    if ($app.MainWindowHandle -eq [IntPtr]::Zero) { throw 'Installed app did not open a native window.' }
    python (Join-Path $PSScriptRoot 'test-mini-window.py') $app.Id
    if ($LASTEXITCODE -ne 0) { throw 'Native Mini window smoke test failed.' }
    $env:DESYNCED_UI_TEST_NODE = $runtime
    cargo test --manifest-path (Join-Path $projectRoot 'src-tauri/Cargo.toml') --release --lib built_dispatch_workspace -- --ignored
    if ($LASTEXITCODE -ne 0) { throw 'Windows Dispatch browser test failed.' }
    Write-Host ('Installed EXE opened a native window; bundled Node runtime: ' + $version)
} finally {
    if ($app -and -not $app.HasExited) {
        & taskkill.exe /PID $app.Id /T /F 2>$null | Out-Null
    }
    Remove-Item Env:\DESYNCED_UI_TEST_NODE -ErrorAction SilentlyContinue
    if ($fixtureLink -and (Test-Path -LiteralPath $fixtureLink)) {
        # Removing a junction non-recursively leaves its target intact.
        [IO.Directory]::Delete($fixtureLink)
    }
    $env:APPDATA = $oldAppData
    $env:LOCALAPPDATA = $oldLocalAppData
    $uninstaller = Join-Path $installRoot 'uninstall.exe'
    if (Test-Path -LiteralPath $uninstaller) {
        Start-Process -FilePath $uninstaller -ArgumentList '/S' -Wait | Out-Null
    }
    Remove-Item -LiteralPath $testRoot -Recurse -Force -ErrorAction SilentlyContinue
}
