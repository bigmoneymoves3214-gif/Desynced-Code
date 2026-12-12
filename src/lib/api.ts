import { remote, phoneAction } from "./dispatch";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type { Bootstrap, ProviderConfig } from "./types";
export const native = isTauri();
export const emptyState: Bootstrap = {
  projects: [],
  sessions: [],
  providers: [],
  changes: [],
  servers: [],
  connectedServers: [],
  permissionMode: "ask",
  hostPlatform: "preview",
  windowsVmEnabled: false,
  vmTargets: [],
};
export async function api<T>(
  action: string,
  payload: Record<string, unknown> = {},
): Promise<T> {
  if (remote) return phoneAction<T>(action, payload);
  if (!native)
    throw new Error(
      "This action needs the Desynced desktop app. Start it with npm run desktop:dev.",
    );
  return invoke<T>("dispatch", { action, payload });
}
export async function chooseDirectory(): Promise<string | null> {
  if (!native)
    throw new Error("Open the desktop app to select a local workspace.");
  const path = await open({
    directory: true,
    multiple: false,
    title: "Choose your project",
  });
  return typeof path === "string" ? path : null;
}
export async function chooseDocument(): Promise<string | null> {
  if (!native)
    throw new Error("Open the desktop app to import local documentation.");
  const path = await open({
    multiple: false,
    title: "Import knowledge",
    filters: [
      { name: "Text & Markdown", extensions: ["md", "txt", "markdown"] },
    ],
  });
  return typeof path === "string" ? path : null;
}
export async function chooseBinaryFile(): Promise<string | null> {
  if (!native)
    throw new Error("Open the desktop app to inspect a local binary.");
  const path = await open({
    multiple: false,
    title: "Open a binary for inspection",
  });
  return typeof path === "string" ? path : null;
}
export const providerPresets = [
  {
    kind: "deepseek",
    name: "DeepSeek",
    endpoint: "https://api.deepseek.com/v1",
    hint: "OpenAI-compatible API",
    monogram: "D",
  },
  {
    kind: "openai",
    name: "OpenAI",
    endpoint: "https://api.openai.com/v1",
    hint: "Chat Completions API",
    monogram: "O",
  },
  {
    kind: "anthropic",
    name: "Anthropic",
    endpoint: "https://api.anthropic.com/v1",
    hint: "Messages API",
    monogram: "A",
  },
  {
    kind: "gemini",
    name: "Google Gemini",
    endpoint: "https://generativelanguage.googleapis.com/v1beta",
    hint: "GenerateContent API",
    monogram: "G",
  },
  {
    kind: "openrouter",
    name: "OpenRouter",
    endpoint: "https://openrouter.ai/api/v1",
    hint: "OpenAI-compatible model routing",
    monogram: "R",
  },
  {
    kind: "custom",
    name: "Custom endpoint",
    endpoint: "http://localhost:11434/v1",
    hint: "Your OpenAI-compatible API",
    monogram: "/",
  },
];
export function newProvider(kind: string): ProviderConfig {
  const preset = providerPresets.find((p) => p.kind === kind)!;
  return {
    id: crypto.randomUUID(),
    kind,
    name: preset.name,
    endpoint: preset.endpoint,
    model: "",
    capabilities: {
      tools: true,
      streaming: true,
      vision: false,
      structuredOutput: false,
      reasoning: false,
      contextWindow: 32000,
      maxOutput: 4096,
      source: "User-configured; confirm with model documentation",
    },
    inputPrice: null,
    outputPrice: null,
  };
}
export function isRunning(status?: string) {
  return (
    status === "running" ||
    status === "approval" ||
    status === "compacting" ||
    status === "waiting"
  );
}
export function relativeTime(time: number) {
  const mins = Math.max(0, Math.floor((Date.now() / 1000 - time) / 60));
  return mins < 1
    ? "Just now"
    : mins < 60
      ? `${mins}m ago`
      : mins < 1440
        ? `${Math.floor(mins / 60)}h ago`
        : new Date(time * 1000).toLocaleDateString();
}
