$ErrorActionPreference = 'Stop'
$bridge = Join-Path $PSScriptRoot 'windows-guest.ps1'
$folder = Join-Path ([IO.Path]::GetTempPath()) ('desynced-guest-contract-' + [Guid]::NewGuid())
[void][IO.Directory]::CreateDirectory($folder)
try {
    $path = Join-Path $folder 'code.txt'
    $created = & $bridge @{ operation='write'; path=$path; content=('first ' + [char]0x03a9); expectedHash='missing' }
    if (-not $created.success) { throw 'New guest file write failed' }
    $read = & $bridge @{ operation='read'; path=$path }
    if ($read.content -ne ('first ' + [char]0x03a9) -or $read.versionHash -eq 'missing') { throw 'Guest read/hash contract failed' }
    $updated = & $bridge @{ operation='write'; path=$path; content='second'; expectedHash=$read.versionHash }
    if (-not $updated.success) { throw 'Versioned replace failed' }
    $conflict = $false
    try { & $bridge @{ operation='write'; path=$path; content='stale'; expectedHash=$read.versionHash } | Out-Null } catch { $conflict = $_.Exception.Message -like '*version conflict*' }
    if (-not $conflict -or [IO.File]::ReadAllText($path) -ne 'second') { throw 'Stale write changed content' }
    $command = & $bridge @{ operation='execute'; command="Write-Output 'guest contract'; exit 7" }
    if ($command.success -or $command.exitCode -ne 7) { throw ('Guest failed-command status contract failed: ' + ($command | ConvertTo-Json -Compress)) }
    $unicode = [string][char]0x03a9
    $echo = & $bridge @{ operation='execute'; command=("Write-Output '" + $unicode + "'") }
    if (-not $echo.success -or $echo.output.Trim() -ne $unicode) { throw 'Guest UTF-8 command contract failed' }
    Write-Host 'Guest text/hash/conflict and command-exit contracts passed locally; no VM was used.'
} finally { Remove-Item -LiteralPath $folder -Recurse -Force }
