# Install Desynced on Windows

This build targets **64-bit Intel/AMD Windows 10 and Windows 11**. Windows ARM64 is not a native build target in this package.

1. Download `Desynced-windows-x64` from the successful Windows job on the repository's [Actions page](https://github.com/bigmoneymoves3214-gif/Desynced-Code/actions/workflows/ci.yml) and extract the ZIP.
2. Run `Desynced_0.1.0_x64-setup.exe`. The `.msi` is an alternative installer; use one installer, not both.
3. The installer installs Microsoft Edge WebView2 if needed. Internet access is required for that download and for model APIs.
4. Open Desynced, select your project folder, and configure a provider API key and model in Settings. Keys stay in Windows Credential Manager. Existing Mac keys and chats do not transfer automatically.

Node.js, Rust, npm, Visual Studio and Python are **not required to run the installed app**. The UnknownCheats MCP includes its own Node runtime; its visible sign-in flow uses installed Microsoft Edge or Google Chrome. Choose Connect Chrome to reuse your signed-in forum session, or Use separate sign-in for the dedicated profile. Either mode can download and read ZIP attachments. Install Git for Windows if you want the agent's Git operations; other tools or compilers your project needs must also be installed.

These installers are currently unsigned. Windows SmartScreen may show an unrecognized-publisher prompt. Check that the download comes from this repository; SHA-256 checksums are included in `SHA256SUMS.txt`. Do not disable Windows security settings.

## Optional Windows virtual machines

The main app works without Hyper-V. The Windows VM feature requires a compatible Windows Pro, Enterprise or Education host with Hyper-V enabled, hardware virtualization enabled in firmware, sufficient memory/storage, and permissions to manage Hyper-V. Windows Home does not include this Hyper-V host feature.

Use your own licensed Windows ISO or standalone VHDX to create a real guest. Configure guest credentials for PowerShell Direct. Driver testing and crash recovery run in the guest; enable nested virtualization only if your guest hypervisor experiment needs it. See [Windows VM setup](WINDOWS-VM.md) for the complete prerequisites and workflow.

Computer use in a VM requires an actively signed-in, unlocked interactive guest desktop. Automated installer checks do not establish that driver tests, guest crashes or every GPU/display configuration work on your machine.

## Build from source

Install Node.js 24 LTS, Rust stable (MSVC toolchain), Visual Studio Build Tools with Desktop Development with C++, and the WebView2 runtime. In the project directory:

```powershell
npm ci
npm run desktop:build -- --bundles nsis,msi
```

Installers are written to `src-tauri/target/release/bundle/nsis/` and `src-tauri/target/release/bundle/msi/`. CI also runs source tests, parses the VM bridges using Windows PowerShell 5.1, checks Win32 input interop layouts, installs the EXE, verifies packaged MCP resources, runs its bundled Node runtime and checks that the installed app opens a native window. It does not run driver crash experiments on the hosted runner.
