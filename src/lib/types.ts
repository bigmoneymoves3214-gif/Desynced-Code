export type Page =
  | "chat"
  | "chats"
  | "projects"
  | "agents"
  | "changes"
  | "mcp"
  | "skills"
  | "settings"
  | "tools";
export interface Project {
  id: string;
  name: string;
  path: string;
  createdAt: number;
}
export interface Session {
  id: string;
  projectId: string;
  title: string;
  providerId: string;
  model: string;
  reasoningEffort?: string | null;
  status: string;
  createdAt: number;
  executionTarget?: string | null;
  enabledSkills?: string[];
}
export interface Usage {
  inputTokens: number;
  outputTokens: number;
  estimatedCost: number | null;
}
export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}
export interface Message {
  author?: { provider: string; model: string } | null;
  id: string;
  sessionId: string;
  role: string;
  content: string;
  toolCalls: ToolCall[];
  toolCallId: string | null;
  createdAt: number;
  usage: Usage;
  images?: { mimeType: string; data: string; width: number; height: number }[];
  observation?: boolean;
}
export interface Capabilities {
  tools: boolean;
  streaming: boolean;
  vision: boolean;
  structuredOutput: boolean;
  reasoning: boolean;
  contextWindow: number;
  maxOutput: number;
  source: string;
}
export interface ProviderConfig {
  id: string;
  name: string;
  kind: string;
  endpoint: string;
  model: string;
  capabilities: Capabilities;
  inputPrice: number | null;
  outputPrice: number | null;
}
export interface Provider {
  config: ProviderConfig;
  hasKey: boolean;
}
export interface Change {
  hiddenFromChat?: boolean;
  id: string;
  sessionId: string;
  path: string;
  before: string | null;
  after: string | null;
  status: string;
  createdAt: number;
}
export interface ServerConfig {
  id: string;
  name: string;
  transport: string;
  command: string;
  args: string[];
  url: string;
  envRefs: Record<string, string>;
  useAuth: boolean;
  enabled: boolean;
  builtin?: boolean;
  autoConnect?: boolean;
  workingDirectory?: string | null;
  env?: Record<string, string>;
}
export interface ToolSchema {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}
export interface AgentEvent {
  sessionId: string;
  kind: string;
  data: Record<string, unknown>;
  createdAt: number;
}
export interface ExternalChat {
  id: string;
  source: "codex" | "claude";
  title: string;
  cwd?: string | null;
  modifiedAt: number;
  messageCount: number;
  importedSessionId?: string | null;
  warnings: string[];
}
export interface ExternalChatPreview {
  chat: ExternalChat;
  messages: { role: string; content: string }[];
  warnings?: string[];
  truncated?: boolean;
  importable?: boolean;
}
export interface Bootstrap {
  projects: Project[];
  sessions: Session[];
  providers: Provider[];
  changes: Change[];
  servers: ServerConfig[];
  connectedServers: string[];
  mcpSources?: { id: string; source: string; userScope: boolean }[];
  mcpErrors?: { id: string; error: string }[];
  permissionMode: string;
  hostPlatform: string;
  windowsVmEnabled: boolean;
  vmTargets: VmTarget[];
  externalChats?: ExternalChat[];
  externalChatErrors?: string[];
}
export interface VmTarget {
  id: string;
  name: string;
  vmId: string;
  username: string;
  enabled: boolean;
  managed?: boolean;
  driverLab?: boolean;
  storagePath?: string | null;
}
export interface Skill {
  id: string;
  title: string;
  body: string;
  version: string;
  source: string;
}
export interface Approval {
  id: string;
  tool: string;
  arguments: Record<string, unknown>;
  sessionId: string;
}

export interface CompactionInfo {
  lastMessageId: string;
  beforeTokens: number;
  afterTokens: number;
  createdAt: number;
}
export interface UserQuestion {
  id: string;
  questions: {
    prompt: string;
    options?: { label: string; description?: string }[];
  }[];
}
export interface ChatControls {
  question?: UserQuestion | null;
  revision?: number;
  compaction?: CompactionInfo | null;
  queue: { id: string; text: string; steering: boolean }[];
  goal: {
    text: string;
    status: string;
    evidence?: string;
    persistent?: boolean;
  } | null;
}
