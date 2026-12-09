$ErrorActionPreference = 'Stop'
$source = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'windows-computer.ps1'))
$pattern = "(?s)Add-Type -TypeDefinition @'\r?\n(.*?)\r?\n'@"
$match = [regex]::Match($source,$pattern)
if (-not $match.Success) {throw 'Guest input interop definitions were not found'}
Add-Type -TypeDefinition $match.Groups[1].Value
$size = [Runtime.InteropServices.Marshal]::SizeOf([type][DesyncedDesktop+Input])
$expected = if ([IntPtr]::Size -eq 8) {40} else {28}
if ($size -ne $expected) {throw ('SENDINPUT layout mismatch: ' + $size)}
Write-Host ('Guest interop compiled; INPUT size is ' + $size + ' bytes. No screen capture or input was performed.')
