// Disposable, deterministic protocol fixture. Never used by the application.
import readline from "node:readline";
import http from "node:http";
import { appendFileSync } from "node:fs";
if (process.env.DESYNCED_MCP_START_LOG) appendFileSync(process.env.DESYNCED_MCP_START_LOG, `${process.pid}\n`);
function result(request) {
  if (request.id === undefined || request.id === null) return null;
  if (request.method === "initialize")
    return {
      protocolVersion: request.params.protocolVersion,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "desynced-test-fixture", version: "1.0.0" },
    };
  if (request.method === "ping") return {};
  if (request.method === "tools/list")
    return {
      tools: [
        {
          name: "echo",
          description: "Echo a test value",
          inputSchema: {
            type: "object",
            properties: { text: { type: "string" } },
            required: ["text"],
            additionalProperties: false,
          },
        },
      ],
    };
  if (request.method === "tools/call")
    return {
      content: [{ type: "text", text: request.params.arguments.text }],
      isError: false,
    };
  throw new Error("Unknown fixture method");
}
function reply(request) {
  try {
    const value = result(request);
    return value === null
      ? null
      : { jsonrpc: "2.0", id: request.id, result: value };
  } catch {
    return {
      jsonrpc: "2.0",
      id: request.id,
      error: { code: -32601, message: "Method not found" },
    };
  }
}
if (process.argv.includes("--http")) {
  const server = http.createServer(async (req, res) => {
    if (req.method !== "POST") {
      res.writeHead(405);
      res.end();
      return;
    }
    let input = "";
    for await (const chunk of req) input += chunk;
    const response = reply(JSON.parse(input));
    if (response === null) {
      res.writeHead(202);
      res.end();
    } else {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(response));
    }
  });
  server.listen(0, "127.0.0.1", () =>
    console.log(
      JSON.stringify({ url: `http://127.0.0.1:${server.address().port}/mcp` }),
    ),
  );
} else {
  const lines = readline.createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    const response = reply(JSON.parse(line));
    if (response) process.stdout.write(JSON.stringify(response) + "\n");
  });
}
