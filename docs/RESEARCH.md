# Windows and hypervisor research library

The app bundles 14 skills, 13 research chapters and a release-specific Windows offset reference. The new chapters alone contain over 2,500 lines. This is original engineering guidance with linked references and proposed experiments, not a claim that every target/build or experiment has been verified.

All chapters are available in **Skills & knowledge**, compiled into the native app, and indexed individually in SQLite FTS5. Relevant chunks are retrieved for a task rather than placing the entire library into every model request.

| Chapter                                                                         | Focus                                                                         |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [Symbols and offsets](../skills/research/01-symbols-and-offsets.md)             | Exact image/PDB identity, ntoskrnl RVAs, structure offsets, confidence labels |
| [Memory and address spaces](../skills/research/02-memory-and-address-spaces.md) | Paging, VA/PA namespaces, MDLs, object lifetime, MMIO                         |
| [IRQL and I/O](../skills/research/03-irql-io-and-driver-lifetimes.md)           | Request ownership, cancellation, initialization and unload                    |
| [Hypervisor design](../skills/research/04-hypervisor-design.md)                 | Backend choices, state inventory, milestones and failure categories           |
| [EPT/NPT](../skills/research/05-ept-npt-and-invalidation.md)                    | Mapping ownership, invalidation, large-page splits and contention             |
| [TLFS and nesting](../skills/research/06-hyperv-tlfs-and-nesting.md)            | Synthetic interfaces, hypercalls, VTLs and L0/L1/L2                           |
| [WHP](../skills/research/07-windows-hypervisor-platform.md)                     | Supported userspace partition/VP lifecycle and exit handling                  |
| [ARM64](../skills/research/08-arm64-and-portability.md)                         | Stage-2 translation, architecture separation and portability tests            |
| [Intel VMCS](../skills/research/09-intel-vmcs-fields.md)                        | 44 selected field encodings and validation experiments                        |
| [AMD VMCB](../skills/research/10-amd-vmcb-offsets.md)                           | 42 selected legacy byte offsets/storage regions and validation notes          |
| [API contracts](../skills/research/11-low-level-api-cards.md)                   | 12 Windows DDI cards and 8 WHP API cards                                      |
| [Crash lab](../skills/research/12-driver-crash-lab.md)                          | VM setup, experiment state, dump prerequisites, evidence and recovery         |
| [Experiment matrix](../skills/research/13-test-matrix.md)                       | 38 proposed driver, orchestration and hypervisor experiments                  |

[Windows 10/11 release profiles](../skills/references/windows-offsets.md) retain their reference-only status. Matching target symbols remain necessary. Intel VMCS encodings are not byte offsets; AMD legacy VMCB fields are byte-relative with a defined base. TLFS describes guest-visible contracts and does not establish private Hyper-V object offsets.

Microsoft, Intel, Arm and pinned Linux v6.12 references were inspected on 2026-12-09. The AMD current documentation entry was discoverable but its full current PDF could not be fetched; selected legacy VMCB layout facts were corroborated with the pinned SVM header. Feature-specific AMD semantics must still be checked against the applicable APM revision. No private Hyper-V or unverified target-build values have been invented.

The proposed experiment matrix is separate from the application's executed regression tests. Live Hyper-V/driver testing has not run on this macOS development host. See [validation](VALIDATION.md) and [VM setup](WINDOWS-VM.md).
