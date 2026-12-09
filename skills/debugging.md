---
name: Debugging and verification
version: 1.0.0
tags: debugging, windbg, crash, logs, failure, test, verification
source: Desynced editorial diagnostic methodology
---

Start with the exact failing input, expected outcome, actual outcome, binary identity, OS/tool versions and reproduction steps. Separate observations from hypotheses. Track stage boundaries and explicit success signals. A missing output file is not proof that an earlier stage never started.

For logging, check compile-time gates, destination path, file-open errors, buffering, flush/close and permissions. Capture the first failing error code before cleanup can overwrite it. Record structured stage start/result events and ensure failures propagate to callers. Do not expose secrets in diagnostic logs.

For a crash, preserve exception code/address, module base/version, register state, faulting instruction, call stack and relevant memory. Match symbols to the image. Inspect dump completeness and optimized/inlined frames. For a hang, collect multiple stacks over time and distinguish blocked I/O, deadlock, livelock and slow progress.

Build the smallest reproducer that retains the suspected failure mechanism. Test one hypothesis at a time with an expected observation. Check both success and failure paths, cancellation, timeout, partial output and restart recovery. A patch must address the demonstrated root cause rather than hide an error or add arbitrary delays.

Final report: symptom; trigger; root cause; evidence; targeted fix; test result; remaining uncertainty. Include commands and exit codes where available. Clearly label an unexecuted test plan.

References: https://learn.microsoft.com/en-us/windows-hardware/drivers/debugger/ ; target language debugger and sanitizer documentation.
