# Windows VM driver laboratory

Desynced creates real Generation 2 Hyper-V virtual machines on supported Windows hosts. It can install/test software and load drivers inside a configured guest, observe guest crashes, collect evidence and restore a checkpoint. Ordinary guest bugchecks are normally contained in the guest; hypervisor, host and assigned-device faults prevent an absolute host-crash guarantee.

## Host and guest setup

Settings → Windows VMs appears only on Windows. Enable **Allow Agent for Windows VMs** after Hyper-V is installed and its PowerShell module is available. The host account needs Hyper-V management rights. Windows Home does not include the Hyper-V role. Desynced does not install optional Windows features, elevate itself or reboot the host automatically. [PowerShell Direct requirements](https://learn.microsoft.com/en-us/windows-server/virtualization/hyper-v/powershell-direct).

Choose **Create VM**:

1. Select your Windows ISO, or a detached standalone Windows VHDX with checkpoints merged.
2. Select storage and configure RAM, processor count, disk size and an optional existing network switch. Networking defaults to disconnected.
3. Select Secure Boot, virtual TPM and optional nested virtualization as appropriate for your test configuration. Nested capability depends on the host CPU/platform.
4. Create the VM. An ISO gets a new dynamic VHDX; a prepared VHDX is copied before being attached. The source image is preserved.
5. Start the VM and open **Console**. Install Windows when using an ISO.
6. Configure its Windows administrator account/password in Desynced and select **Test**.
7. Enable **Allow driver lab experiments** only for a disposable test guest.

Supply Windows installation media, licensing, guest tools, compiler and WDK yourself. Windows installation is currently manual through VMConnect. The agent has command/file access; AI screen/mouse interaction is not implemented. Existing guests can also be added from the discovered inventory.

## VM-backed chat

Open a new chat with a project folder and choose **VM · your guest** in the execution-target selector before sending its first message. That target stays bound to the chat. Host file inspection remains read-only; host shell, file mutation, Git execution and MCP tools are excluded from that chat even with Bypass Permissions. Managed uploads and evidence downloads are explicit transfer paths. An ordinary “This computer” chat retains host tools.

Ask the agent to upload the project, build inside Windows, prepare a checkpoint and run a driver experiment. Project staging omits links, `.git`, `.desynced`, common generated/dependency directories and `.env` files; inspect reported skipped paths. Uploads are bounded to 5,000 files / 512 MiB per project transfer, or 512 MiB per individual file.

## Tools

| Tool                                  | Operation                                                                                  |
| ------------------------------------- | ------------------------------------------------------------------------------------------ |
| vm_list                               | Enabled target inventory/current VM state                                                  |
| vm_start / vm_stop                    | Start or shut down the configured guest                                                    |
| vm_checkpoint / vm_restore_checkpoint | Guest recovery checkpoint and explicit restoration                                         |
| vm_upload_project / vm_upload_file    | Scoped host source transfer into guest storage                                             |
| vm_execute                            | Guest PowerShell commands, builds and tests                                                |
| vm_read_file / vm_write_file          | Guest text with SHA-256 version checks                                                     |
| lab_prepare                           | Persist a run, checkpoint the guest, configure dumps and capture boot identity             |
| lab_run_driver                        | Run one guest `.sys` service load or `.inf` package installation and optional test command |
| lab_observe                           | Bounded observation of boot state, bugcheck events and dump evidence                       |
| lab_collect                           | Copy fresh dumps/System.evtx into a new project artifacts folder and write a manifest      |

A `.sys` legacy kernel service and an INF/PnP package are different deployment models. Upload all required package files; package staging alone does not prove a matching device started. Specialized lab operations reject detected physical/GPU assignments. Experimental hypervisor work can use an outer guest with nested virtualization exposed.

## Crash evidence and recovery

Preparation records pagefile information; changed dump settings can require reboot. Reboot when needed, then prepare a fresh run before loading the driver. The pre-load probe rejects a stale baseline after a restart.

Runs distinguish a failed driver/test command, bugcheck evidence, an inconclusive transport loss/restart and `completed_no_observed_bugcheck`. The latter applies only to its specific workload and measured interval. A disconnect or timeout never establishes a passing test. Event-query failure also prevents a clean result. A fresh dump/event supports crash observation; identifying the faulty driver still requires dump analysis.

Collect before restoring. Artifacts are placed under `.desynced/lab-artifacts/<run-id>/<collection-id>` in the selected project. The manifest contains run context, paths, sizes, SHA-256 values, skips and errors. Oversize dumps are reported as skipped. Restore the named checkpoint through the agent or the **Driver experiments** result list in settings; restoration discards newer guest changes.

Guest passwords use Windows Credential Manager. The model never receives them. Fixed compiled bridges receive scripts/payload/credentials through private stdin; only noncredential request fields enter the guest script. Password matches are redacted from structured output.

Normal modes ask before VM/lab tools. Bypass Permissions skips those prompts while retaining target/platform/schema gates. Cancellation terminates the host bridge but may leave a dispatched guest command running. Inspect state before retrying. Interrupted creation can leave partial resources, so inspect inventory and the creation error before trying again.

## Validation boundary

Local tests cover creation contracts, source staging, guest-session tool selection, platform gates, credential redaction, crash-result classification and research retrieval. PowerShell 7 syntax parsing passed on macOS. CI additionally parses the bridges with Windows PowerShell 5.1 on its Windows job. That CI job has not run in this session. Real Hyper-V creation, PowerShell Direct, checkpoint recovery and deliberate guest bugchecks still require live Windows validation.
