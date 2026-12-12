$ErrorActionPreference = 'Stop'
$failed = $false
foreach ($name in @('hyperv-host.ps1', 'windows-guest.ps1', 'windows-computer.ps1', '../src-tauri/native/dictation.ps1')) {
    $tokens = $null; $errors = $null
    $path = Join-Path $PSScriptRoot $name
    [void][Management.Automation.Language.Parser]::ParseFile($path, [ref]$tokens, [ref]$errors)
    if ($errors.Count -gt 0) {
        $failed = $true
        foreach ($issue in $errors) { Write-Host ($name + ':' + $issue.Extent.StartLineNumber + ': ' + $issue.Message) }
    } else { Write-Host ($name + ': syntax valid') }
}
if ($failed) { exit 1 }
