---
name: Windows VM driver testing
version: 1.0.0
tags: Hyper-V, driver, BSOD, bugcheck, checkpoint, crash dump, PowerShell Direct, Driver Verifier
---

Use this skill for repeatable Windows driver experiments inside a configured Hyper-V guest.
Read [the complete lab procedure](research/12-driver-crash-lab.md) and select relevant cases from [the experiment matrix](research/13-test-matrix.md).

## Intake

- Confirm the chat's VM execution target.
- Identify the driver binary, matching PDB, architecture and deployment model.
- Distinguish a legacy kernel service from an INF/PnP package.
- Confirm the guest has the required compiler, debugger and administrator account.
- Confirm dump/pagefile settings and reboot prerequisites.
- Confirm the test workload actually exercises the driver's relevant path.
- Record the guest Windows build/UBR and tested binary hash.
- Keep the host out of driver installation and experimental execution.

## Tool procedure

1. Inspect enabled targets with vm_list; start the selected guest if needed.
2. Inspect host project sources using read-only tools.
3. Transfer required files with vm_upload_project or vm_upload_file, preserving package layout.
4. Prepare an experiment with lab_prepare; retain its runId and checkpoint.
5. If configuration needs reboot, reboot then prepare a fresh baseline before testing.
6. Run the guest driver workload once with lab_run_driver.
7. Observe with lab_observe for a stated interval.
8. Collect with lab_collect and inspect skipped/error entries.
9. Analyze actual guest dumps/logs using matching symbols.
10. Restore the recorded checkpoint after collecting required evidence.

## Evidence rules

A disconnect, timeout or changed boot identity is insufficient to claim a confirmed bugcheck.
A successful service-registration request is insufficient to claim a driver loaded.
A successful load is insufficient to claim the device initialized or the test exercised it.
A fresh dump/event is evidence of a crash; root-cause attribution still requires analysis.
Report completed_no_observed_bugcheck only for its stated workload and interval.
Do not call it proof that the driver cannot crash.
Do not retry an ambiguous load automatically; inspect state or restore first.
Do not restore before collecting evidence that would be lost.

## Recovery and reporting

Keep every experiment's checkpoint, driver hash, commands, exit codes and observation window.
List collected artifact paths and hashes, oversize skips and unavailable evidence.
Separate a failed load from a test assertion failure and a bugcheck observation.
Preserve the exact guest configuration so another run can reproduce the issue.
If this host cannot run Hyper-V, state that live VM testing was not performed.
