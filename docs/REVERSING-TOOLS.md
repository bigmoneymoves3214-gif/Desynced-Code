# Reversing tools

Open **Tools** in the sidebar. These utilities work locally and do not need a model API key.

## Binary inspection

Select a file on this computer to inspect it without executing or modifying it. For PE32/PE32+ files the inspector reports the image machine/base/entry point, sections and their access flags/entropy, data directories, bounded imports/exports, and PDB metadata when available. SHA-256, a paged hex view, and filtered printable ASCII/UTF-16LE extraction are also available for ordinary non-PE files.

The inspector caps files at 128 MiB, hex reads at 4096 bytes per page, and strings output at 500 matches. It surfaces malformed input and truncation. It does not decompile/disassemble code or verify Authenticode trust. A certificate-table entry only indicates signature metadata is present; flags such as ASLR/DEP/CFG describe header configuration. Section entropy and timestamps are evidence to interpret, not verdicts.

Entropy uses every byte for sections up to 1 MiB and a uniformly spaced sample for larger sections; the report states the scope and sample size. Agent reports are additionally capped to roughly 24 KiB with explicit truncation notes so large symbol tables do not crowd out the conversation context.

## Address calculator

Convert between RVA, VA and raw file offsets using the loaded PE. Address arithmetic uses BigInt so 64-bit addresses stay exact. Supply an actual runtime module base when ASLR matters. Header addresses, section ranges, raw padding, ambiguous overlaps, and virtual tails must be interpreted separately; zero-filled memory may have no file offset. Certificate-directory addresses are raw offsets.

## Saved workflows

Save reusable task prompts for all projects or one project. Built-in starters cover crash-dump triage, symbol/PDB validation, build diagnostics and ETW trace review. **Use** prepares a new chat draft: review the prompt and send it yourself. Saving or selecting a workflow does not run a command, change permissions or install a driver. The existing approval mode and VM boundaries apply once you send the task.

The three native read-only tools `inspect_binary`, `read_binary_hex` and `extract_binary_strings` also let the agent inspect samples inside its selected workspace. Files picked outside the workspace remain a manual inspection; picking a file does not expand the agent's filesystem scope.

## Debugging reference

For an existing dump, WinDbg's `!analyze -v` is a starting point. Preserve the dump's hash, OS build, bugcheck/exception parameters and the exact suspect-module identity. Configure matching symbols with `.sympath` or `.symfix` and investigate symbol-load failures rather than accepting guessed layouts. Automated analysis does not establish root cause by itself. Driver load, verifier configuration, restart and deliberate crash experiments belong in the configured guest workflow, not an unplanned host command.

References: [Microsoft PE specification](https://learn.microsoft.com/en-us/windows/win32/debug/pe-format), [WinDbg analysis extension](https://learn.microsoft.com/en-us/windows-hardware/drivers/debugger/using-the--analyze-extension), [Windows debugger symbol paths](https://learn.microsoft.com/en-us/windows-hardware/drivers/debugger/symbol-path).

## Motion

The interface uses short page/dialog/menu entrances and subtle control feedback. Streamed text, saved assistant history and panel resizing remain stable. The operating system's reduced-motion preference disables animations and transitions, including spinners and pulses; status text remains available.
