import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PROJECT_ROOT = fileURLToPath(new URL("..", import.meta.url));

for (const bundled of [
  false,
  ...(process.env.DESYNCED_TEST_BUNDLE ? [true] : []),
]) {
  test(`MCP ${bundled ? "bundled" : "source"} server speaks stdio and exposes its tools`, async (t) => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), "uc-mcp-server-"));
    const resources = path.resolve(
      PROJECT_ROOT,
      "../../src-tauri/resources/uc",
    );
    const child = spawn(
      bundled
        ? path.join(
            resources,
            process.platform === "win32" ? "node.exe" : "node",
          )
        : process.execPath,
      bundled
        ? [path.join(resources, "server.mjs"), "serve"]
        : ["--import", "tsx", "src/index.ts", "serve"],
      {
        cwd: PROJECT_ROOT,
        env: {
          ...process.env,
          UC_MCP_DATA_DIR: dataDir,
          UC_CONNECTOR: "separate",
          UC_BROWSER: "off",
          UC_LOG_LEVEL: "error",
          UC_REQUEST_DELAY_MS: "0",
        },
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    t.after(() => {
      child.kill("SIGTERM");
    });

    const responses = new Map<number, any>();
    const badLines: string[] = [];
    let buffer = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      let index: number;
      while ((index = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (!line) continue;
        try {
          const message = JSON.parse(line);
          if (typeof message.id === "number")
            responses.set(message.id, message);
        } catch {
          badLines.push(line);
        }
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });

    const waitFor = async (id: number, timeoutMs = 20_000) => {
      const started = Date.now();
      while (Date.now() - started < timeoutMs) {
        const message = responses.get(id);
        if (message) return message;
        if (child.exitCode !== null) {
          throw new Error(`server exited with ${child.exitCode}: ${stderr}`);
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error(`timed out waiting for response ${id}; stderr=${stderr}`);
    };
    const send = (message: unknown) =>
      child.stdin.write(JSON.stringify(message) + "\n");

    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "test", version: "1.0.0" },
      },
    });
    const initialize = await waitFor(1);
    assert.equal(initialize.result.serverInfo.name, "uc-forum-mcp");
    assert.equal(typeof initialize.result.protocolVersion, "string");

    send({ jsonrpc: "2.0", method: "notifications/initialized" });

    send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    const list = await waitFor(2);
    const names = list.result.tools
      .map((tool: { name: string }) => tool.name)
      .sort();
    assert.deepEqual(names, [
      "uc_download",
      "uc_get_post",
      "uc_get_thread",
      "uc_index_forum",
      "uc_list_forums",
      "uc_list_threads",
      "uc_login",
      "uc_read_download",
      "uc_search",
      "uc_status",
    ]);
    for (const tool of list.result.tools) {
      assert.ok(
        tool.description.length > 20,
        `${tool.name} needs a description`,
      );
      assert.equal(tool.inputSchema.type, "object");
    }

    send({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "uc_status", arguments: {} },
    });
    const call = await waitFor(3);
    const text = call.result?.content?.[0]?.text ?? "";
    assert.match(text, /Session: guest/);
    assert.match(text, /Browser: mode=off/);
    assert.match(text, /Local index: 0 thread/);

    assert.deepEqual(
      badLines,
      [],
      "stdout must only contain JSON-RPC messages",
    );
  });
}
