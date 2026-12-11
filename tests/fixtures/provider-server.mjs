// Local API contract fixture. No provider keys or network services are used.
import http from "node:http";
const server = http.createServer(async (req, res) => {
  if (req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ data: [{ id: "fixture-model" }] }));
    return;
  }
  let input = "";
  for await (const chunk of req) input += chunk;
  const body = JSON.parse(input),
    gemini = req.url.includes("/models/"),
    anthropic = req.url.endsWith("/messages"),
    truncated = req.url.includes("/truncated/");
  if (req.url.includes("/silent/")) return;
  if (req.url.includes("/inspect-effort/")) {
    const settings = Object.fromEntries(
      [
        "thinking",
        "reasoning_effort",
        "reasoning",
        "output_config",
        "generationConfig",
        "max_tokens",
        "max_completion_tokens",
      ]
        .filter((key) => key in body)
        .map((key) => [key, body[key]]),
    );
    const text = JSON.stringify(settings);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify(
        gemini
          ? { candidates: [{ content: { parts: [{ text }] } }] }
          : anthropic
            ? { content: [{ type: "text", text }] }
            : { choices: [{ message: { content: text } }] },
      ),
    );
    return;
  }
  if (req.url.includes("/continuation/")) {
    const prior = body.messages.find((m) => m.role === "assistant");
    if (prior && prior.reasoning_content !== "fixture-opaque-state") {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({ error: { message: "reasoning_content is missing" } }),
      );
      return;
    }
    const historical = body.messages.some(
      (m) =>
        typeof m.content === "string" &&
        m.content.includes("Historical transcript"),
    );
    const deltas =
      prior || historical
        ? [
            {
              content: historical
                ? "Recovered legacy context"
                : "Completed tool round",
            },
          ]
        : [
            { reasoning_content: "fixture-opaque-" },
            { reasoning_content: "state" },
            {
              tool_calls: [
                {
                  index: 0,
                  id: "c",
                  type: "function",
                  function: { name: "list_directory", arguments: "{}" },
                },
              ],
            },
          ];
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const delta of deltas)
      res.write("data: " + JSON.stringify({ choices: [{ delta }] }) + "\n\n");
    res.end("data: [DONE]\n\n");
    return;
  }
  const wire = gemini
    ? {
        candidates: [
          {
            content: { parts: [{ text: "Привет, fixture." }] },
            finishReason: "STOP",
          },
        ],
        usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
      }
    : anthropic
      ? {
          content: [{ type: "text", text: "Привет, fixture." }],
          usage: { input_tokens: 10, output_tokens: 5 },
        }
      : {
          choices: [
            {
              message: { role: "assistant", content: "Привет, fixture." },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        };
  if (
    body.stream === false ||
    (gemini && !req.url.includes("streamGenerateContent"))
  ) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(wire));
    return;
  }
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  if (req.url.includes("/long/")) {
    const event =
      "data: " +
      JSON.stringify({
        padding: "p".repeat(8192),
        choices: [{ delta: { content: "x" } }],
      }) +
      "\r\n\r\n";
    for (let i = 0; i < 600; i++) res.write(event);
    res.end("data: [DONE]\r\n\r\n");
    return;
  }
  let frames = gemini
    ? [wire]
    : anthropic
      ? [
          { type: "message_start", message: { usage: { input_tokens: 10 } } },
          {
            type: "content_block_delta",
            delta: { type: "text_delta", text: "Привет, " },
          },
          {
            type: "content_block_delta",
            delta: { type: "text_delta", text: "fixture." },
          },
          { type: "message_delta", usage: { output_tokens: 5 } },
          { type: "message_stop" },
        ]
      : [
          { choices: [{ delta: { content: "Привет, " } }] },
          { choices: [{ delta: { content: "fixture." } }] },
          {
            choices: [{ delta: {}, finish_reason: "stop" }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          },
        ];
  if (truncated) frames = [frames[0]];
  const bytes = Buffer.from(
    frames.map((f) => `data: ${JSON.stringify(f)}\r\n\r\n`).join("") +
      (!anthropic && !gemini && !truncated ? "data: [DONE]\r\n\r\n" : ""),
  );
  // Split within UTF-8 code points as well as inside SSE delimiters.
  for (let i = 0; i < bytes.length; i += 7) res.write(bytes.subarray(i, i + 7));
  res.end();
});
server.listen(0, "127.0.0.1", () =>
  console.log(
    JSON.stringify({ url: `http://127.0.0.1:${server.address().port}` }),
  ),
);
