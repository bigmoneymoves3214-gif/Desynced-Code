import { runtimeArchitecture } from "./runtime-target.mjs";
import { build } from "esbuild";
import {
  cp,
  mkdir,
  chmod,
  readFile,
  writeFile,
  access,
} from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { execFileSync, execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
const download = (url) =>
  new Promise((resolve, reject) =>
    execFile(
      process.platform === "win32" ? "curl.exe" : "curl",
      [
        "-fLsS",
        "--retry",
        "2",
        "--connect-timeout",
        "10",
        "--max-time",
        "120",
        url,
      ],
      { encoding: "buffer", maxBuffer: 150 * 1024 * 1024, timeout: 150000 },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    ),
  );
const runtimeArch = runtimeArchitecture(process, process.env.DESYNCED_RUNTIME_ARCH);
const root = fileURLToPath(new URL("..", import.meta.url));
const out = path.join(root, "src-tauri/resources/uc");
await mkdir(path.join(out, "node_modules"), { recursive: true });
const bundle = await build({
  entryPoints: [path.join(root, "vendor/uc-forum-mcp/src/index.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  outfile: path.join(out, "server.mjs"),
  external: ["playwright"],
  metafile: true,
  legalComments: "eof",
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module';const require=__createRequire(import.meta.url);",
  },
});
const notices = new Map();
for (const input of Object.keys(bundle.metafile.inputs)) {
  let directory = path.dirname(path.resolve(root, input));
  while (directory.startsWith(path.join(root, "node_modules"))) {
    try {
      const metadata = JSON.parse(
        await readFile(path.join(directory, "package.json"), "utf8"),
      );
      if (metadata.name) {
        const parts = [];
        for (const name of [
          "LICENSE",
          "LICENSE.md",
          "LICENSE.txt",
          "license",
          "NOTICE",
          "NOTICE.txt",
        ]) {
          try {
            parts.push(await readFile(path.join(directory, name), "utf8"));
          } catch {}
        }
        if (parts.length)
          notices.set(
            metadata.name,
            `${metadata.name} ${metadata.version || ""}\n${parts.join("\n")}`,
          );
        break;
      }
    } catch {}
    const parent = path.dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
}
await writeFile(
  path.join(out, "THIRD-PARTY-NOTICES.txt"),
  [...notices.values()].join("\n\n-----\n\n"),
);
for (const name of ["playwright", "playwright-core"])
  await cp(
    path.join(root, "node_modules", name),
    path.join(out, "node_modules", name),
    { recursive: true },
  );
await cp(
  path.join(root, "vendor/uc-forum-mcp/LICENSE"),
  path.join(out, "LICENSE-uc-forum-mcp"),
);
const executable = path.join(
  out,
  process.platform === "win32" ? "node.exe" : "node",
);
let copy = true;
try {
  const version = await readFile(path.join(out, "runtime-version"), "utf8");
  await access(executable);
  copy = !version.startsWith(`official:${process.platform}:${runtimeArch}:`);
} catch {}
if (copy) {
  console.log("Resolving official Node 24 LTS runtime…");
  const index = JSON.parse(
    (await download("https://nodejs.org/dist/index.json")).toString("utf8"),
  );
  const release = index.find((r) => r.lts && r.version.startsWith("v24."));
  if (!release) throw Error("No supported Node 24 LTS distribution found");
  const platform =
    process.platform === "win32"
      ? "win"
      : process.platform === "darwin"
        ? "darwin"
        : "linux";
  const stem = `node-${release.version}-${platform}-${runtimeArch}`;
  const archive = stem + (platform === "win" ? ".zip" : ".tar.gz");
  const base = `https://nodejs.org/dist/${release.version}/`;
  const sums = (await download(base + "SHASUMS256.txt")).toString("utf8");
  const expected = sums
    .split("\n")
    .find((line) => line.trim().endsWith("  " + archive))
    ?.split(/\s+/)[0];
  if (!expected)
    throw Error("Node checksum manifest is missing the requested distribution");
  console.log(`Downloading ${archive}…`);
  const bytes = await download(base + archive);
  if (createHash("sha256").update(bytes).digest("hex") !== expected)
    throw Error("Node runtime checksum mismatch");
  const temp = await mkdtemp(path.join(os.tmpdir(), "desynced-node-"));
  try {
    const file = path.join(temp, archive);
    await writeFile(file, bytes);
    if (platform === "win") {
      const quote = (s) => "'" + s.replaceAll("'", "''") + "'";
      execFileSync("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory(${quote(file)}, ${quote(temp)})`,
      ]);
    } else execFileSync("tar", ["-xzf", file, "-C", temp]);
    await cp(
      path.join(
        temp,
        stem,
        ...(platform === "win" ? ["node.exe"] : ["bin", "node"]),
      ),
      executable,
    );
    await chmod(executable, 0o755);
    await cp(path.join(temp, stem, "LICENSE"), path.join(out, "LICENSE-Node"));
    await writeFile(
      path.join(out, "runtime-version"),
      `official:${process.platform}:${runtimeArch}:${release.version}:${expected}`,
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
await access(path.join(out, "LICENSE-Node"));
console.log(
  `Bundled UnknownCheats MCP and official Node runtime (${runtimeArch}). Uses installed Chrome/Edge for sign-in.`,
);
