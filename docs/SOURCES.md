# Reference provenance

The built-in knowledge is original editorial guidance. It is not a mirror of the linked documentation, a certified course or proof of any target-specific layout. Each skill records its version and references. Match the target's toolchain, symbols and OS build when applying it.

Primary documentation inspected during the 2026-12-09 implementation:

- [Tauri 2](https://v2.tauri.app/): native desktop architecture, security/capabilities and packaging.
- [Official Rust MCP SDK](https://docs.rs/rmcp/): client lifecycle, stdio and Streamable HTTP transports. The application pins the tested 0.8 series in Cargo.lock; consult that version's API when changing code, rather than assuming the latest major is source compatible.
- [OpenAI function calling](https://developers.openai.com/api/docs/guides/function-calling): model/tool/result iteration and streamed function arguments. This increment uses an OpenAI Chat Completions adapter; it does not claim a Responses implementation.
- [Microsoft kernel-mode architecture guide](https://learn.microsoft.com/en-us/windows-hardware/drivers/kernel/): kernel managers and driver research concepts.
- [Microsoft public symbol server](https://learn.microsoft.com/en-us/windows-hardware/drivers/debugger/microsoft-public-symbols): symbol-path configuration and local symbol caches.
- [Microsoft x64 calling convention](https://learn.microsoft.com/en-us/cpp/build/x64-calling-convention): register arguments, shadow storage and ABI interpretation.
- [Hex-Rays documentation](https://docs.hex-rays.com/): disassembly, cross-references and decompiler workflows. No specific IDA database, license or user MCP integration was available for validation.

Access dates describe the inspected reference entry points, not verification of every sentence or every linked subpage. The knowledge library intentionally requires fresh evidence for version-dependent details.

New references for the Desynced update:

- [Hyper-V PowerShell Direct](https://learn.microsoft.com/en-us/windows-server/virtualization/hyper-v/powershell-direct): host/guest requirements and remoting.
- [LobeHub brand icons](https://github.com/lobehub/lobe-icons): locally bundled provider SVGs, MIT license included under public/brands.
- [Windows layout profile sources](../skills/references/windows-offsets.md): per-release Vergilius links and target verification status.

## VM laboratory and architecture research

The linked chapters contain the detailed source locations and verification status: [research index](RESEARCH.md). Additional inspected primary sources include [New-VM](https://learn.microsoft.com/en-us/powershell/module/hyper-v/new-vm), [firmware configuration](https://learn.microsoft.com/en-us/powershell/module/hyper-v/set-vmfirmware), [crash-dump configuration](https://learn.microsoft.com/en-us/windows-hardware/drivers/debugger/enabling-a-kernel-mode-dump-file), [Driver Verifier](https://learn.microsoft.com/en-us/windows-hardware/drivers/devtest/driver-verifier), [Intel VMCS encoding appendix](https://cdrdv2-public.intel.com/843859/332831-sdm-vol-3d-dec-24.pdf), [Hyper-V TLFS](https://learn.microsoft.com/en-us/virtualization/hyper-v-on-windows/reference/tlfs), [WHP API definitions](https://learn.microsoft.com/en-us/virtualization/api/hypervisor-platform/hypervisor-platform), and [Arm stage-2 translation](https://support.arm.com/documentation/102142/0100/Stage-2-translation).

Selected architectural numeric facts were cross-checked against pinned [Linux v6.12 VMX](https://raw.githubusercontent.com/torvalds/linux/v6.12/arch/x86/include/asm/vmx.h) and [SVM](https://raw.githubusercontent.com/torvalds/linux/v6.12/arch/x86/include/asm/svm.h) declarations. The library does not copy their implementation routines or comments. The [AMD APM entry](https://docs.amd.com/v/u/en-US/24593_3.44_APM_Vol2) was located, but fetching its full current document failed; that limitation is stated in the VMCB chapter. Numeric architectural identifiers are kept separate from private Windows/Hyper-V layouts.
