---
name: Driver crash laboratory and evidence procedure
version: 1.0.0
checked: 2026-12-09
status: researched reference; target-specific runtime validation required
---

# Driver crash laboratory and evidence procedure

## A real VM, with explicit setup dependencies

Desynced creates a Generation 2 Hyper-V VM on a supported Windows host.
An ISO path creates a virtual disk and attaches installation media.
Windows still needs to be installed through the VM console.
A prepared VHDX path copies a detached standalone disk before attaching it.
The original image is not attached as a writable test disk.
Neither route bundles a Windows image, license, WDK or compiler.
PowerShell Direct needs a working supported Windows guest and its configured account.

[New-VM](https://learn.microsoft.com/en-us/powershell/module/hyper-v/new-vm),
[VMConnect](https://learn.microsoft.com/en-us/windows-server/virtualization/hyper-v/virtual-machine-connection),
and [PowerShell Direct](https://learn.microsoft.com/en-us/windows-server/virtualization/hyper-v/powershell-direct)
explain the platform operations.

## Prepared baseline

1. Install Windows and its updates in the guest.
2. Create a dedicated guest administrator account.
3. Install the compiler/WDK/debugger needed by this project.
4. Record the guest architecture and Windows build/UBR.
5. Configure Desynced's guest credentials and test the connection.
6. Enable driver lab access for that guest.
7. Keep physical/GPU passthrough disconnected from the lab guest.
8. Configure dump collection and inspect pagefile prerequisites.
9. Reboot when configuration requires it.
10. Prepare a new run after that reboot so the baseline boot identity is current.
11. Keep a clean checkpoint/image for repeated experiments.
12. Select this VM as the execution target in a new chat.

## Agent tool sequence

```text
vm_list
vm_start(targetId)
vm_upload_project(targetId, sourcePath, guestPath)
vm_upload_file(targetId, sourcePath, guestPath)
lab_prepare(targetId, dumpType)
lab_run_driver(targetId, runId, driverPath, driverKind, serviceName, testCommand)
lab_observe(targetId, runId, observeSeconds)
lab_collect(targetId, runId, maxMiB)
vm_restore_checkpoint(targetId, name)
```

Arguments above describe a sequence, not executable shell syntax.
The host upload source is constrained to the selected project.
The guest destination is interpreted inside the selected Windows VM.
Upload all files belonging to an INF package, preserving their relative layout.
An INF install request does not guarantee a matching device exists or starts.
A legacy .sys service is a different deployment model from PnP/KMDF packages.
Choose the deployment model the driver actually implements.

## Experiment state

- checkpointing: the run is recorded before checkpoint creation.
- configuring: a checkpoint exists and guest dump configuration is being attempted.
- preparation_failed: preparation did not complete; inspect the error and checkpoint.
- prepared: the baseline and checkpoint were recorded.
- running: the request is persisted before driver execution begins.
- awaiting_observation: the driver/test command returned; crash observation is still pending.
- driver_or_test_failed: a reported load/test exit code was unsuccessful.
- bugcheck_evidence_found: a fresh bugcheck event or dump was observed.
- inconclusive: transport or evidence was insufficient for a stronger conclusion.
- inconclusive_restart: the guest restarted or reported an unclean shutdown without sufficient attribution.
- completed_no_observed_bugcheck: command success and a bounded observation interval found no bugcheck evidence.

The final state is a measured observation, not a proof of universal driver correctness.
A run cannot silently repeat its driver-load operation after transport loss.
Prepare another run only after inspecting or restoring the guest.

## Dump configuration

The lab supports small and kernel dump configuration inside the guest.
It enables automatic restart so remoting can recover after a guest bugcheck.
It records pagefile information instead of assuming dump prerequisites are satisfied.
Some settings require a reboot before they take effect.
A guest can crash without producing a usable dump when storage/pagefile conditions fail.

[Kernel dump setup](https://learn.microsoft.com/en-us/windows-hardware/drivers/debugger/enabling-a-kernel-mode-dump-file)
and [system failure configuration](https://learn.microsoft.com/en-us/troubleshoot/windows-client/performance/configure-system-failure-and-recovery-options)
define the Windows configuration contract.

## What counts as evidence

- A fresh WER SystemErrorReporting event 1001 supports a guest bugcheck observation.
- A newly modified crash dump supports crash-evidence collection.
- A Kernel-Power event 41 alone does not identify the failing driver.
- A remoting disconnect alone proves only that observation was interrupted.
- A changed boot identity establishes a restart, not its cause.
- A driver service creation result does not establish a successful load.
- A successful load does not establish successful device initialization.
- A successful command does not establish that a requested test exercised the driver.
- A dump needs analysis before assigning root cause to a particular binary.
- Preserve clock context when correlating guest timestamps with host events.

## Collection and restoration

- Collect evidence before restoring a checkpoint.
- The collector exports the guest System event log.
- It copies fresh Minidump/MEMORY.DMP files within the selected byte budget.
- Oversize files appear as skipped; they must not be reported as collected.
- Each collection gets a new project artifact subdirectory.
- The manifest records the run, paths, sizes, hashes and collection errors.
- Keep the exact tested driver binary and matching private PDB beside the dump.
- Restore the run's named checkpoint only after required evidence is available.
- Checkpoint restore discards newer guest changes, including uncollected evidence.
- Reconfirm guest readiness and boot identity before the next experiment.

## Driver Verifier experiments

Use Verifier only inside the disposable test guest.
Choose the specific driver under test rather than casually selecting every driver.
Record the selected checks and reboot state.
Treat a Verifier-induced bugcheck as test evidence requiring analysis.
Do not promote guest signing/debugging changes into host configuration.
Keep a recovery checkpoint before enabling crash-oriented verification.

[Driver Verifier](https://learn.microsoft.com/en-us/windows-hardware/drivers/devtest/driver-verifier)
documents its testing scope and potential to crash a system.

## Bounds of containment

Ordinary guest kernel faults normally terminate or restart the guest Windows instance.
That separation is the reason for VM-based driver testing.
It is not an absolute guarantee against a hypervisor bug, host fault or assigned-device interaction.
The lab refuses its specialized operations when physical/GPU assignments are detected.
The current provider has command/file access and opens VMConnect for manual installation.
It does not implement an AI interactive desktop-control or automatic Windows-installation engine.
Live Hyper-V creation and guest bugcheck testing require a Windows validation host.
