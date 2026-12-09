# Compiled host bridge. $p and $guestSource arrive through native private stdin.
$ErrorActionPreference = 'Stop'
try {
    if ($p.operation -eq 'status') {
        @{ available = [bool](Get-Command Get-VM -ErrorAction SilentlyContinue); provider = 'Hyper-V'; platform = 'windows' } | ConvertTo-Json -Compress
        exit 0
    }
    Import-Module Hyper-V -ErrorAction Stop
    if ($p.operation -eq 'inventory') {
        @{ switches = @(Get-VMSwitch | ForEach-Object { @{ id = $_.Id.ToString(); name = $_.Name; type = $_.SwitchType.ToString() } }) } | ConvertTo-Json -Depth 5 -Compress
        exit 0
    }
    if ($p.operation -eq 'list') {
        $items = @(Get-VM | ForEach-Object { @{ vmId = $_.Id.ToString(); name = $_.Name; state = $_.State.ToString(); generation = $_.Generation } })
        ConvertTo-Json -InputObject $items -Depth 5 -Compress
        exit 0
    }
    if ($p.operation -eq 'create') {
        if (Get-VM -Name $p.name -ErrorAction SilentlyContinue) { throw 'A VM with this name already exists' }
        $source = Get-Item -LiteralPath $p.sourcePath
        $storage = Get-Item -LiteralPath $p.storageDirectory
        if ($source.PSIsContainer -or -not $storage.PSIsContainer) { throw 'Select a source file and an existing storage directory' }
        $folder = Join-Path $storage.FullName ('desynced-' + [Guid]$p.creationId)
        if (Test-Path -LiteralPath $folder) { throw 'Creation directory already exists; inspect the previous attempt' }
        $createdVM = $null
        [void][IO.Directory]::CreateDirectory($folder)
        Set-Content -LiteralPath (Join-Path $folder '.desynced-managed') -Value $p.creationId
        try {
            $disk = Join-Path $folder 'system.vhdx'
            if ($p.sourceKind -eq 'vhdx') {
                if ($source.Extension -ine '.vhdx') { throw 'The prepared image must be a VHDX file' }
                foreach ($attachment in @(Get-VM | Get-VMHardDiskDrive | Where-Object { $_.Path -eq $source.FullName })) {
                    if ((Get-VM -Id $attachment.VMId).State -ne 'Off') { throw 'Power off the source VM before cloning its disk' }
                }
                $sourceDisk = Get-VHD -Path $source.FullName
                if ($sourceDisk.Attached -or $sourceDisk.VhdType -eq 'Differencing') { throw 'Use a detached, standalone VHDX image; merge checkpoints before cloning' }
                Copy-Item -LiteralPath $source.FullName -Destination $disk
            } elseif ($p.sourceKind -eq 'iso') {
                if ($source.Extension -ine '.iso') { throw 'Select a Windows ISO' }
                New-VHD -Path $disk -Dynamic -SizeBytes ([UInt64]$p.diskGiB * 1GB) | Out-Null
            } else { throw 'Unsupported Windows image type' }
            $parameters = @{ Name = [string]$p.name; Generation = 2; MemoryStartupBytes = ([Int64]$p.memoryGiB * 1GB); VHDPath = $disk; Path = $folder }
            if ($p.switchId) { $parameters.SwitchName = (Get-VMSwitch -Id ([Guid]$p.switchId)).Name }
            $createdVM = New-VM @parameters
            Set-VM -VM $createdVM -AutomaticCheckpointsEnabled $false -CheckpointType Standard -AutomaticStartAction Nothing -AutomaticStopAction ShutDown
            Set-VMProcessor -VM $createdVM -Count $p.processors -ExposeVirtualizationExtensions ([bool]$p.nestedVirtualization)
            if ($p.secureBoot) { Set-VMFirmware -VM $createdVM -EnableSecureBoot On -SecureBootTemplate MicrosoftWindows }
            else { Set-VMFirmware -VM $createdVM -EnableSecureBoot Off }
            if ($p.virtualTpm) { Set-VMKeyProtector -VM $createdVM -NewLocalKeyProtector; Enable-VMTPM -VM $createdVM }
            if ($p.sourceKind -eq 'iso') { $dvd = Add-VMDvdDrive -VM $createdVM -Path $source.FullName -Passthru; Set-VMFirmware -VM $createdVM -FirstBootDevice $dvd }
            @{ vmId = $createdVM.Id.ToString(); storagePath = $folder; state = 'Off'; installationRequired = ($p.sourceKind -eq 'iso') } | ConvertTo-Json -Compress
        } catch {
            if ($createdVM) { Remove-VM -VM $createdVM -Force -ErrorAction SilentlyContinue }
            if ((Test-Path -LiteralPath (Join-Path $folder '.desynced-managed')) -and ((Get-Content -LiteralPath (Join-Path $folder '.desynced-managed') -Raw).Trim() -eq $p.creationId)) { Remove-Item -LiteralPath $folder -Recurse -Force -ErrorAction SilentlyContinue }
            throw
        }
        exit 0
    }
    $vm = Get-VM -Id ([Guid]$p.vmId)
    switch ($p.operation) {
        'state' { @{ state = $vm.State.ToString(); uptimeSeconds = $vm.Uptime.TotalSeconds; status = $vm.Status } | ConvertTo-Json -Compress }
        'start' { Start-VM -VM $vm -Confirm:$false; @{ success = $true; state = 'Starting' } | ConvertTo-Json -Compress }
        'stop' {
            if ($p.force) { Stop-VM -VM $vm -TurnOff -Confirm:$false } else { Stop-VM -VM $vm -Confirm:$false }
            @{ success = $true; state = 'Stopping' } | ConvertTo-Json -Compress
        }
        'checkpoint' { Checkpoint-VM -VM $vm -SnapshotName $p.name -Confirm:$false; @{ success = $true; checkpoint = $p.name } | ConvertTo-Json -Compress }
        'restore' {
            $snapshot = Get-VMSnapshot -VM $vm -Name $p.name
            if (@($snapshot).Count -ne 1) { throw 'Checkpoint name must identify exactly one snapshot' }
            Restore-VMSnapshot -VMSnapshot $snapshot -Confirm:$false
            @{ success = $true; restored = $p.name } | ConvertTo-Json -Compress
        }
        default {
            if ($p.operation -like 'lab_*') {
                $assigned = @()
                if (Get-Command Get-VMAssignableDevice -ErrorAction SilentlyContinue) { $assigned += @(Get-VMAssignableDevice -VMName $vm.Name) }
                if (Get-Command Get-VMGpuPartitionAdapter -ErrorAction SilentlyContinue) { $assigned += @(Get-VMGpuPartitionAdapter -VMName $vm.Name) }
                if ($assigned.Count -gt 0) { throw 'Driver lab operations require a guest without assigned physical/GPU devices' }
            }
            $secret = ConvertTo-SecureString $p.password -AsPlainText -Force
            $credential = New-Object System.Management.Automation.PSCredential($p.username, $secret)
            $session = New-PSSession -VMId $vm.Id -Credential $credential
            try {
                if ($p.operation -eq 'computer') {
                    $result = Invoke-Command -Session $session -ScriptBlock {
                        param($request,$source,$job)
                        $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
                        $folder = Join-Path $env:ProgramData ('Desynced\ComputerUse\' + [Guid]$job)
                        $taskName = 'Desynced-Computer-' + [Guid]$job
                        [void][IO.Directory]::CreateDirectory($folder)
                        $registered = $false
                        try {
                            $acl = New-Object Security.AccessControl.DirectorySecurity
                            $acl.SetAccessRuleProtection($true,$false)
                            foreach ($sid in @($identity.User,(New-Object Security.Principal.SecurityIdentifier('S-1-5-18')))) {
                                $rule = New-Object Security.AccessControl.FileSystemAccessRule($sid,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
                                $acl.AddAccessRule($rule)
                            }
                            Set-Acl -LiteralPath $folder -AclObject $acl
                            $scriptPath = Join-Path $folder 'computer.ps1'; $requestPath = Join-Path $folder 'request.json'; $responsePath = Join-Path $folder 'response.json'
                            [IO.File]::WriteAllText($scriptPath,$source,(New-Object Text.UTF8Encoding($false)))
                            [IO.File]::WriteAllText($requestPath,($request|ConvertTo-Json -Depth 12 -Compress),(New-Object Text.UTF8Encoding($false)))
                            $arguments = '-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File "' + $scriptPath + '" -RequestPath "' + $requestPath + '" -ResponsePath "' + $responsePath + '"'
                            $action = New-ScheduledTaskAction -Execute (Join-Path $PSHOME 'powershell.exe') -Argument $arguments
                            $principal = New-ScheduledTaskPrincipal -UserId $identity.Name -LogonType Interactive -RunLevel Highest
                            $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Seconds 30) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
                            Register-ScheduledTask -TaskName $taskName -Action $action -Principal $principal -Settings $settings | Out-Null
                            $registered = $true
                            Start-ScheduledTask -TaskName $taskName
                            $deadline = [DateTime]::UtcNow.AddSeconds(20)
                            while (-not (Test-Path -LiteralPath $responsePath)) {
                                if ([DateTime]::UtcNow -gt $deadline) {throw 'Guest Computer Use helper did not respond. Log in and unlock the configured account; check guest script/task policy.'}
                                Start-Sleep -Milliseconds 100
                            }
                            [IO.File]::ReadAllText($responsePath) | ConvertFrom-Json
                        } finally {
                            if ($registered) {Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue;Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue}
                            Remove-Item -LiteralPath $folder -Recurse -Force -ErrorAction SilentlyContinue
                        }
                    } -ArgumentList $p.computerRequest,$computerSource,$p.computerJobId
                    ConvertTo-Json -InputObject $result -Depth 14 -Compress
                } elseif ($p.operation -eq 'upload') {
                    Invoke-Command -Session $session -ScriptBlock { param($path) [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path)) } -ArgumentList $p.guestPath
                    Copy-Item -LiteralPath $p.sourcePath -Destination $p.guestPath -ToSession $session -Force
                    @{ success = $true; guestPath = $p.guestPath } | ConvertTo-Json -Compress
                } elseif ($p.operation -eq 'upload_project') {
                    Invoke-Command -Session $session -ScriptBlock { param($path) [void][IO.Directory]::CreateDirectory($path) } -ArgumentList $p.guestPath
                    Get-ChildItem -LiteralPath $p.sourcePath -Force | Copy-Item -Destination $p.guestPath -ToSession $session -Recurse -Force
                    @{ success = $true; guestPath = $p.guestPath; files = $p.fileCount } | ConvertTo-Json -Compress
                } elseif ($p.operation -eq 'collect') {
                    $files = Invoke-Command -Session $session -ScriptBlock {
                        param($since, $run)
                        $since = [DateTime]::Parse($since).ToUniversalTime()
                        $folder = Join-Path $env:ProgramData ('Desynced\Lab\' + $run)
                        [void][IO.Directory]::CreateDirectory($folder)
                        $events = Join-Path $folder 'System.evtx'
                        & wevtutil.exe epl System $events /ow:true
                        if ($LASTEXITCODE -ne 0) { throw 'Could not export the guest System event log' }
                        $items = @((Get-Item -LiteralPath $events))
                        if (Test-Path -LiteralPath (Join-Path $env:SystemRoot 'MEMORY.DMP')) { $items += Get-Item -LiteralPath (Join-Path $env:SystemRoot 'MEMORY.DMP') }
                        if (Test-Path -LiteralPath (Join-Path $env:SystemRoot 'Minidump')) { $items += Get-ChildItem -LiteralPath (Join-Path $env:SystemRoot 'Minidump') -Filter '*.dmp' -File }
                        @($items | Where-Object { $_.LastWriteTimeUtc -ge $since } | ForEach-Object { @{ path = $_.FullName; name = $_.Name; bytes = $_.Length; modifiedUtc = $_.LastWriteTimeUtc.ToString('o') } })
                    } -ArgumentList $p.sinceUtc, $p.runId
                    $copied = @(); $skipped = @(); [Int64]$total = 0
                    foreach ($file in @($files)) {
                        if ($total + [Int64]$file.bytes -gt [Int64]$p.maxBytes) { $skipped += $file; continue }
                        $destination = Join-Path $p.artifactDirectory ([IO.Path]::GetFileName([string]$file.name))
                        if (Test-Path -LiteralPath $destination) { throw 'Artifact destination already exists' }
                        Copy-Item -FromSession $session -LiteralPath $file.path -Destination $destination
                        $total += [Int64]$file.bytes
                        $copied += @{ path = $destination; guestPath = $file.path; bytes = (Get-Item -LiteralPath $destination).Length; sha256 = (Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash.ToLowerInvariant() }
                    }
                    @{ files = $copied; skipped = $skipped; bytes = $total } | ConvertTo-Json -Depth 8 -Compress
                } else {
                    $guestRequest = @{ operation = $p.operation; command = $p.command; workingDirectory = $p.workingDirectory; path = $p.path; content = $p.content; expectedHash = $p.expectedHash; dumpType = $p.dumpType; autoReboot = $p.autoReboot; sinceUtc = $p.sinceUtc; driverPath = $p.driverPath; driverKind = $p.driverKind; serviceName = $p.serviceName; testCommand = $p.testCommand }
                    $result = Invoke-Command -Session $session -ScriptBlock ([ScriptBlock]::Create($guestSource)) -ArgumentList $guestRequest
                    ConvertTo-Json -InputObject $result -Depth 10 -Compress
                }
            } finally { Remove-PSSession -Session $session -ErrorAction SilentlyContinue }
        }
    }
} catch {
    $message = $_.Exception.Message
    if ($p.password) { $message = $message.Replace([string]$p.password, '[redacted]') }
    @{ error = $message; success = $false } | ConvertTo-Json -Depth 4 -Compress
    exit 1
}
