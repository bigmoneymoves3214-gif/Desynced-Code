---
name: C and C++ analysis
version: 1.0.0
tags: c, cpp, c++, lifetime, memory, undefined behavior
source: Desynced editorial reference; ISO C/C++ language rules and compiler documentation
---

Identify the compiler, target triple, language standard, ABI, build flags and optimization level. A platform typedef or pointer size is not a universal integer width. Separate translation, linkage, initialization and runtime failures.

Track object lifetime and ownership through allocation, moves, aliases, destruction and asynchronous callbacks. Validate every pointer-length pair, multiplication, addition and signed-to-unsigned conversion before allocating or indexing. A successful allocation does not establish initialization. Avoid dereferencing a foreign process pointer in the local address space. Copy raw bytes into suitably aligned storage rather than assuming packed structure casts are valid.

Look for use-after-free, double-free, mismatched new/delete or allocator families, invalidated iterators, dangling string_views, stack-returned addresses, union type punning and strict-aliasing violations. For concurrency, establish the synchronization relation; volatile does not replace atomics or locks. Check cancellation while preserving destructor execution.

Windows handles require the correct close function and INVALID_HANDLE_VALUE versus null handling. Capture GetLastError immediately after a failing call; do not infer failure from a stale last-error value after success. Validate partial reads and writes and distinguish DWORD lengths from size_t. Prefer RAII wrappers with explicit ownership.

For cross-module C++ boundaries, inspect CRT allocation compatibility, exception handling, RTTI, structure packing and calling convention. Avoid sharing STL layouts across incompatible compiler versions. Use AddressSanitizer/UndefinedBehaviorSanitizer where supported and a debugger on the exact failing build.

Example: a vector's data pointer captured by a lambda becomes invalid after growth. Prove this by recording capacity, reproducing reallocation and inspecting the allocation's lifetime. Fix the ownership rather than increasing capacity and calling the symptom resolved.

References: https://isocpp.github.io/CppCoreGuidelines/CppCoreGuidelines ; https://learn.microsoft.com/en-us/cpp/build/x64-software-conventions
