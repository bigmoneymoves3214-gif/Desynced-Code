param($request)
$ErrorActionPreference = 'Stop'
function Invoke-GuestCommand($command, $workingDirectory) {
    $bootstrap = @'
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
# .NET Framework may prefix redirected stdin with a BOM. Decode the raw
# stream explicitly instead of letting that prefix become part of a command.
$reader=[IO.StreamReader]::new([Console]::OpenStandardInput(),[Text.UTF8Encoding]::new($false),$true)
$source=$reader.ReadToEnd()
$global:LASTEXITCODE=0
& ([ScriptBlock]::Create($source))
$succeeded=$?
$code=$LASTEXITCODE
if(-not $succeeded -and $code -eq 0){$code=1}
exit $code
'@
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($bootstrap))
    $info = New-Object Diagnostics.ProcessStartInfo
    $info.FileName = Join-Path $PSHOME $(if ($env:OS -ne 'Windows_NT') { 'pwsh' } elseif ($PSVersionTable.PSEdition -eq 'Core') { 'pwsh.exe' } else { 'powershell.exe' })
    $info.Arguments = '-NoLogo -NoProfile -NonInteractive -OutputFormat Text -EncodedCommand ' + $encoded
    $info.UseShellExecute = $false; $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true; $info.RedirectStandardOutput = $true; $info.RedirectStandardError = $true
    $info.StandardOutputEncoding = [Text.Encoding]::UTF8; $info.StandardErrorEncoding = [Text.Encoding]::UTF8
    if ($workingDirectory) { $info.WorkingDirectory = $workingDirectory }
    $process = New-Object Diagnostics.Process
    $process.StartInfo = $info
    try {
        [void]$process.Start()
        $stdout = $process.StandardOutput.ReadToEndAsync(); $stderr = $process.StandardError.ReadToEndAsync()
        $bytes = [Text.Encoding]::UTF8.GetBytes($command)
        $process.StandardInput.BaseStream.Write($bytes,0,$bytes.Length); $process.StandardInput.Close()
        $process.WaitForExit()
        $text = $stdout.GetAwaiter().GetResult() + $stderr.GetAwaiter().GetResult()
        $truncated = $text.Length -gt 100000
        if ($truncated) { $text = $text.Substring(0,100000) }
        @{ success = ($process.ExitCode -eq 0); exitCode = $process.ExitCode; output = $text; truncated = $truncated }
    } finally { $process.Dispose() }
}
function Assert-GuestAdministrator {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'The configured guest account must be an administrator for driver lab operations' }
}
function Get-GuestIdentity {
    $os = Get-CimInstance Win32_OperatingSystem
    $version = Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion'
    @{ computer = [Environment]::MachineName; build = $os.BuildNumber; revision = $version.UBR; architecture = $os.OSArchitecture; lastBootUtc = $os.LastBootUpTime.ToUniversalTime().ToString('o') }
}
switch ($request.operation) {
    'execute' {
        Invoke-GuestCommand $request.command $request.workingDirectory
    }
    'read' {
        if (-not (Test-Path -LiteralPath $request.path -PathType Leaf)) { @{ exists = $false; content = $null; versionHash = 'missing' }; break }
        $file = Get-Item -LiteralPath $request.path
        if ($file.Length -gt 524288) { throw 'File exceeds the 512 KiB text limit' }
        @{ exists = $true; content = [IO.File]::ReadAllText($file.FullName); versionHash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
    }
    'write' {
        $exists = Test-Path -LiteralPath $request.path
        $actual = if ($exists) { (Get-FileHash -LiteralPath $request.path -Algorithm SHA256).Hash.ToLowerInvariant() } else { 'missing' }
        if ($actual -ne $request.expectedHash) { throw 'Guest file version conflict. Read the file again before writing.' }
        $full = [IO.Path]::GetFullPath($request.path); $parent = [IO.Path]::GetDirectoryName($full)
        [void][IO.Directory]::CreateDirectory($parent)
        $temporary = [IO.Path]::Combine($parent, '.desynced-' + [Guid]::NewGuid().ToString() + '.tmp')
        try {
            [IO.File]::WriteAllText($temporary, $request.content, (New-Object System.Text.UTF8Encoding($false)))
            if ($exists) { [IO.File]::Replace($temporary, $full, [NullString]::Value) } else { [IO.File]::Move($temporary, $full) }
        } finally { if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force } }
        @{ success = $true; path = $full; versionHash = (Get-FileHash -LiteralPath $full -Algorithm SHA256).Hash.ToLowerInvariant() }
    }
    'lab_prepare' {
        Assert-GuestAdministrator
        $crash = 'HKLM:\SYSTEM\CurrentControlSet\Control\CrashControl'
        New-Item -Path $crash -Force | Out-Null
        $dump = if ($request.dumpType -eq 'kernel') { 2 } else { 3 }
        $previous = Get-ItemProperty -Path $crash
        $changed = $previous.CrashDumpEnabled -ne $dump
        foreach ($setting in @(@('CrashDumpEnabled',$dump),@('AutoReboot',[int][bool]$request.autoReboot),@('LogEvent',1),@('AlwaysKeepMemoryDump',1))) { New-ItemProperty -Path $crash -Name $setting[0] -PropertyType DWord -Value $setting[1] -Force | Out-Null }
        New-ItemProperty -Path $crash -Name MinidumpDir -PropertyType ExpandString -Value '%SystemRoot%\Minidump' -Force | Out-Null
        New-ItemProperty -Path $crash -Name DumpFile -PropertyType ExpandString -Value '%SystemRoot%\MEMORY.DMP' -Force | Out-Null
        [void][IO.Directory]::CreateDirectory('C:\Desynced\workspace')
        @{ success = $true; identity = Get-GuestIdentity; dumpType = $request.dumpType; autoReboot = [bool]$request.autoReboot; pageFiles = @(Get-CimInstance Win32_PageFileUsage | Select-Object Name,AllocatedBaseSize); requiresRebootForSomeSettings = $changed }
    }
    'lab_driver' {
        Assert-GuestAdministrator
        $driver = Get-Item -LiteralPath $request.driverPath
        $hash = (Get-FileHash -LiteralPath $driver.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        $output = @(); $global:LASTEXITCODE = 0
        if ($request.driverKind -eq 'sys') {
            if ($driver.Extension -ine '.sys') { throw 'The driver path must identify a .sys file' }
            if (Get-CimInstance Win32_SystemDriver -Filter ("Name='" + $request.serviceName + "'")) { throw 'This service already exists; use a unique disposable service name' }
            $output += & sc.exe create $request.serviceName type= kernel start= demand binPath= $driver.FullName 2>&1
            if ($LASTEXITCODE -ne 0) { throw ('Driver service creation failed: ' + ($output | Out-String)) }
            $output += & sc.exe start $request.serviceName 2>&1
            $loadCode = $LASTEXITCODE
        } elseif ($request.driverKind -eq 'inf') {
            if ($driver.Extension -ine '.inf') { throw 'The driver package must identify an .inf file' }
            $output += & pnputil.exe /add-driver $driver.FullName /install 2>&1
            $loadCode = $LASTEXITCODE
        } else { throw 'Select sys or inf driver installation' }
        $testCode = $loadCode
        if ($loadCode -eq 0 -and $request.testCommand) {
            $test = Invoke-GuestCommand $request.testCommand $null
            $output += $test.output
            $testCode = $test.exitCode
        }
        @{ driverSha256 = $hash; loadExitCode = $loadCode; testExitCode = $testCode; commandCompleted = $true; output = ($output | Out-String -Width 240); identity = Get-GuestIdentity }
    }
    'lab_probe' {
        $since = [DateTime]::Parse($request.sinceUtc).ToUniversalTime()
        $queryErrors = @()
        $events = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; Id = @(1001,41); StartTime = $since.ToLocalTime() } -ErrorAction SilentlyContinue -ErrorVariable queryErrors | Where-Object { ($_.Id -eq 1001 -and $_.ProviderName -eq 'Microsoft-Windows-WER-SystemErrorReporting') -or ($_.Id -eq 41 -and $_.ProviderName -eq 'Microsoft-Windows-Kernel-Power') } | Select-Object -First 20 | ForEach-Object { @{ id = $_.Id; provider = $_.ProviderName; timeUtc = $_.TimeCreated.ToUniversalTime().ToString('o'); message = $_.Message; xml = $_.ToXml() } })
        $dumps = @()
        if (Test-Path -LiteralPath (Join-Path $env:SystemRoot 'Minidump')) { $dumps += @(Get-ChildItem -LiteralPath (Join-Path $env:SystemRoot 'Minidump') -Filter '*.dmp' -File | Where-Object { $_.LastWriteTimeUtc -ge $since } | ForEach-Object { @{ path = $_.FullName; bytes = $_.Length; modifiedUtc = $_.LastWriteTimeUtc.ToString('o') } }) }
        $memory = Join-Path $env:SystemRoot 'MEMORY.DMP'
        if (Test-Path -LiteralPath $memory) { $file = Get-Item -LiteralPath $memory; if ($file.LastWriteTimeUtc -ge $since) { $dumps += @{ path = $file.FullName; bytes = $file.Length; modifiedUtc = $file.LastWriteTimeUtc.ToString('o') } } }
        $querySucceeded = @($queryErrors | Where-Object { $_.FullyQualifiedErrorId -notlike 'NoMatchingEventsFound*' }).Count -eq 0
        @{ eventQuerySucceeded = $querySucceeded; identity = Get-GuestIdentity; events = $events; dumps = $dumps; observedUtc = [DateTime]::UtcNow.ToString('o') }
    }
    default { throw 'Unknown guest operation' }
}
