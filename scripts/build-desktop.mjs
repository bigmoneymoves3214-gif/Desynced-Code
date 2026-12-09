import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

// macOS Perl/hdiutil bundle helpers do not accept Linux's C.UTF-8 locale.
const env = { ...process.env };
if (process.platform === "darwin") {
  env.LC_ALL = "en_US.UTF-8";
  env.LC_CTYPE = "en_US.UTF-8";
  env.LANG = "en_US.UTF-8";
}
const cli = fileURLToPath(
  new URL("../node_modules/@tauri-apps/cli/tauri.js", import.meta.url),
);
const child = spawn(
  process.execPath,
  [cli, "build", ...process.argv.slice(2)],
  { stdio: "inherit", env },
);
child.on("error", (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on("exit", (code) => {
  process.exitCode = code ?? 1;
});
