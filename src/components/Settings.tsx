import { ProviderIcon } from "./ProviderIcon";
import { WindowsVM } from "./WindowsVM";
import { DispatchSettings } from "./DispatchSettings";
import { useState } from "react";
import {
  Plus,
  KeyRound,
  Check,
  ShieldCheck,
  Trash2,
  Cable,
  Eye,
  EyeOff,
  SlidersHorizontal,
  Palette,
  Keyboard,
  HardDrive,
  Lock,
  CircleHelp,
  Network,
} from "../lib/icons";
import { api, newProvider, providerPresets, native } from "../lib/api";
import type { Bootstrap, ProviderConfig } from "../lib/types";
import { Modal, Badge, Busy } from "./ui";
type Props = {
  data: Bootstrap;
  refresh: () => Promise<void>;
  notify: (message: string, error?: boolean) => void;
};
export function Settings({ data, refresh, notify }: Props) {
  const [tab, setTab] = useState("providers"),
    [editing, setEditing] = useState<ProviderConfig | null>(null),
    [key, setKey] = useState(""),
    [show, setShow] = useState(false),
    [busy, setBusy] = useState(""),
    [models, setModels] = useState<string[]>([]),
    [adding, setAdding] = useState(false);
  const edit = (c: ProviderConfig) => {
    setEditing(structuredClone(c));
    setKey("");
    setModels([]);
    setShow(false);
    setAdding(false);
  };
  const run = async (id: string, fn: () => Promise<void>) => {
    setBusy(id);
    try {
      await fn();
    } catch (e) {
      notify(String(e), true);
    } finally {
      setBusy("");
    }
  };
  const save = async () => {
    if (!editing) return;
    await run("save", async () => {
      await api("provider.save", { config: editing, key });
      setKey("");
      setEditing(null);
      await refresh();
      notify("Provider saved. Your key stays in the OS credential store.");
    });
  };
  return (
    <div className="settings-layout">
      <nav className="settings-nav">
        <div className="eyebrow">WORKSPACE SETTINGS</div>
        {[
          { id: "providers", name: "Model providers", icon: KeyRound },
          { id: "permissions", name: "Permissions", icon: ShieldCheck },
          { id: "dispatch", name: "Dispatch", icon: Network },
          ...(data.hostPlatform === "windows"
            ? [{ id: "vm", name: "Windows VMs", icon: HardDrive }]
            : []),
          { id: "appearance", name: "Appearance", icon: Palette },
          { id: "shortcuts", name: "Keyboard shortcuts", icon: Keyboard },
          { id: "storage", name: "Storage & privacy", icon: HardDrive },
        ].map((t) => (
          <button
            key={t.id}
            className={tab === t.id ? "selected" : ""}
            onClick={() => setTab(t.id)}
          >
            <t.icon size={16} />
            {t.name}
          </button>
        ))}
      </nav>
      <div className="settings-content">
        {tab === "dispatch" && <DispatchSettings notify={notify} />}
        {tab === "vm" && data.hostPlatform === "windows" && (
          <WindowsVM data={data} refresh={refresh} notify={notify} />
        )}
        {tab === "providers" && (
          <>
            <div className="page-heading">
              <div>
                <h1>Model providers</h1>
                <p>Manage API connections and model defaults.</p>
              </div>
              <button
                className="button primary"
                onClick={() => setAdding(true)}
              >
                <Plus size={16} />
                Add provider
              </button>
            </div>
            <div className="provider-grid">
              {providerPresets.map((p) => {
                const configs = data.providers.filter(
                  (x) => x.config.kind === p.kind,
                );
                return (
                  <article className="provider-card" key={p.kind}>
                    <div className="provider-card-top">
                      <span className={`provider-logo ${p.kind}`}>
                        <ProviderIcon kind={p.kind} />
                      </span>
                      {configs.some((x) => x.hasKey) ? (
                        <Badge tone="green">Configured</Badge>
                      ) : (
                        <Badge>Not connected</Badge>
                      )}
                    </div>
                    <h3>{p.name}</h3>
                    <p>{p.hint}</p>
                    {configs.map(({ config, hasKey }) => (
                      <button
                        key={config.id}
                        className="provider-connection"
                        onClick={() => edit(config)}
                      >
                        <span>
                          {config.name}
                          <small>{config.model}</small>
                        </span>
                        {hasKey ? (
                          <KeyRound size={14} />
                        ) : (
                          <CircleHelp size={14} />
                        )}
                      </button>
                    ))}
                    <button
                      className="button subtle full"
                      onClick={() => edit(newProvider(p.kind))}
                    >
                      <Plus size={14} />
                      Configure{" "}
                      {p.name === "Custom endpoint" ? "endpoint" : p.name}
                    </button>
                  </article>
                );
              })}
            </div>
            <div className="settings-footnote">
              <SlidersHorizontal size={16} />
              Capabilities and pricing are model-specific. Configure them
              explicitly; estimates are not provider charges.
            </div>
          </>
        )}
        {tab === "permissions" && (
          <>
            <div className="page-heading">
              <div>
                <h1>Agent permissions</h1>
                <p>Decide how Desynced can work in your projects.</p>
              </div>
            </div>
            <div className="permission-options">
              {[
                {
                  id: "ask",
                  title: "Ask before sensitive actions",
                  body: "Read and search freely. Request approval before file writes, renames, deletions, terminal commands and MCP calls.",
                  label: "Recommended",
                },
                {
                  id: "automatic",
                  title: "Automatic read operations",
                  body: "Automatically run registered read-only tools. Sensitive actions continue to require approval.",
                  label: "Conservative automation",
                },
                {
                  id: "trusted",
                  title: "Trusted workspace",
                  body: "Allow file writes and renames automatically. Deletions, shell commands and MCP calls still require explicit approval.",
                  label: "Fewer interruptions",
                },
                {
                  id: "bypass",
                  title: "Bypass Permissions",
                  body: "Run registered tools without approval prompts, including terminal commands, file deletion, MCP calls and enabled VM operations.",
                  label: "Full agent access",
                },
              ].map((p) => (
                <button
                  key={p.id}
                  className={`permission-option ${data.permissionMode === p.id ? "selected" : ""}`}
                  onClick={() =>
                    run(p.id, async () => {
                      await api("settings.permission", { mode: p.id });
                      await refresh();
                      notify(
                        "Permission policy updated. Applies to new agent runs.",
                      );
                    })
                  }
                >
                  <span className="radio">
                    {data.permissionMode === p.id && <span />}
                  </span>
                  <div>
                    <strong>{p.title}</strong>
                    <p>{p.body}</p>
                    <Badge>{p.label}</Badge>
                  </div>
                </button>
              ))}
            </div>
            <div className="notice amber">
              <ShieldCheck size={18} />
              <div>
                <strong>
                  Approvals are an execution boundary, not an OS sandbox.
                </strong>
                <span>
                  Approved shell commands and MCP processes can access resources
                  outside a project. Bypass mode runs these operations without
                  prompts.
                </span>
              </div>
            </div>
          </>
        )}
        {tab === "appearance" && (
          <>
            <div className="page-heading">
              <div>
                <h1>Appearance</h1>
                <p>Theme and panel layout.</p>
              </div>
            </div>
            <div className="appearance-preview">
              <div className="preview-sidebar" />
              <div>
                <i />
                <i />
                <i />
                <b />
              </div>
            </div>
            <div className="setting-row">
              <div>
                <strong>Desynced dark</strong>
                <p>
                  Near-black canvas. Ember red accents. Native system
                  typography.
                </p>
              </div>
              <Badge tone="green">
                <Check size={12} />
                Active
              </Badge>
            </div>
            <p className="muted">
              Drag the sidebar and activity boundaries to resize your workspace.
              Panel widths and visibility are saved on this device.
            </p>
          </>
        )}
        {tab === "shortcuts" && (
          <>
            <div className="page-heading">
              <div>
                <h1>Keyboard shortcuts</h1>
                <p>Keep your hands in the flow.</p>
              </div>
            </div>
            {[
              ["Search sessions & commands", "⌘ / Ctrl K"],
              ["New session", "⌘ / Ctrl N"],
              ["Send request", "Enter"],
              ["New line", "Shift Enter"],
              ["Close dialog", "Esc"],
            ].map(([name, key]) => (
              <div className="setting-row" key={name}>
                <span>{name}</span>
                <kbd>{key}</kbd>
              </div>
            ))}
          </>
        )}
        {tab === "storage" && (
          <>
            <div className="page-heading">
              <div>
                <h1>Storage & privacy</h1>
                <p>Understand where your work lives.</p>
              </div>
            </div>
            {[
              [
                "Conversations & history",
                "SQLite in the native application data directory. Includes messages, execution events and file snapshots.",
              ],
              [
                "API credentials",
                "Native OS credential storage. No plaintext fallback. Credential values are never returned to the UI.",
              ],
              [
                "Model requests",
                "Your selected provider receives conversation context, retrieved knowledge and authorized tool results.",
              ],
              [
                "Knowledge",
                "Documentation is indexed locally using SQLite FTS5. No embedding service is contacted.",
              ],
              [
                "Process environment",
                "Provider credentials are not injected into shell or MCP processes. Shell processes inherit other environment variables.",
              ],
              [
                "Telemetry",
                "This application contains no analytics or telemetry SDK.",
              ],
            ].map(([title, body]) => (
              <div className="setting-row" key={title}>
                <div>
                  <strong>{title}</strong>
                  <p>{body}</p>
                </div>
              </div>
            ))}
            <div className="notice">
              <HardDrive size={18} />
              <div>
                <strong>
                  {native ? "Native desktop runtime" : "Browser preview"}
                </strong>
                <span>
                  {native
                    ? "Local storage and controlled tools are available."
                    : "Local file operations, credentials and agents require the Tauri desktop app."}
                </span>
              </div>
            </div>
          </>
        )}
      </div>
      {adding && (
        <Modal
          title="Add a model provider"
          subtitle="Every model is replaceable. Your workspace is independent."
          close={() => setAdding(false)}
        >
          <div className="provider-pick">
            {providerPresets.map((p) => (
              <button key={p.kind} onClick={() => edit(newProvider(p.kind))}>
                <span className={`provider-logo ${p.kind}`}>
                  <ProviderIcon kind={p.kind} />
                </span>
                <span>
                  <strong>{p.name}</strong>
                  <small>{p.hint}</small>
                </span>
                <Plus size={16} />
              </button>
            ))}
          </div>
        </Modal>
      )}
      {editing && (
        <Modal
          title={`Configure ${providerPresets.find((p) => p.kind === editing.kind)?.name}`}
          subtitle="Connect directly to your chosen model API."
          close={() => setEditing(null)}
          wide
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
            className="form"
          >
            <div className="form-grid">
              <label>
                Connection name
                <input
                  required
                  value={editing.name}
                  onChange={(e) =>
                    setEditing({ ...editing, name: e.target.value })
                  }
                />
              </label>
              <label>
                Model ID
                <input
                  required
                  placeholder="Enter the exact model identifier"
                  value={editing.model}
                  list="discovered-models"
                  onChange={(e) =>
                    setEditing({ ...editing, model: e.target.value })
                  }
                />
                <datalist id="discovered-models">
                  {models.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </label>
            </div>
            <label>
              API base URL
              <input
                required
                type="url"
                value={editing.endpoint}
                onChange={(e) =>
                  setEditing({ ...editing, endpoint: e.target.value })
                }
              />
            </label>
            <label>
              API key{" "}
              <span className="muted">
                {data.providers.some(
                  (p) => p.config.id === editing.id && p.hasKey,
                )
                  ? "· Stored securely; leave blank to keep"
                  : "· Required to run models"}
              </span>
              <div className="password-input">
                <input
                  autoComplete="off"
                  type={show ? "text" : "password"}
                  value={key}
                  onChange={(e) => setKey(e.target.value)}
                  placeholder="Stored in your OS credential manager"
                />
                <button
                  type="button"
                  aria-label={show ? "Hide API key" : "Show API key"}
                  onClick={() => setShow(!show)}
                >
                  {show ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </label>
            <div className="form-section">
              <h3>Model capabilities</h3>
              <p>
                Confirm against your model's documentation. Discovery lists IDs;
                it does not prove capabilities.
              </p>
              <div className="capability-checks">
                {(
                  [
                    "tools",
                    "streaming",
                    "structuredOutput",
                    "reasoning",
                  ] as const
                ).map((key) => (
                  <label key={key}>
                    <input
                      type="checkbox"
                      checked={editing.capabilities[key]}
                      onChange={(e) =>
                        setEditing({
                          ...editing,
                          capabilities: {
                            ...editing.capabilities,
                            [key]: e.target.checked,
                          },
                        })
                      }
                    />
                    {
                      {
                        tools: "Tool calling",
                        streaming: "Streaming",
                        structuredOutput: "Structured output",
                        reasoning: "Reasoning",
                      }[key]
                    }
                  </label>
                ))}
              </div>
              <div className="form-grid">
                <label>
                  Context window
                  <input
                    type="number"
                    min={4096}
                    required
                    value={editing.capabilities.contextWindow}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        capabilities: {
                          ...editing.capabilities,
                          contextWindow: Number(e.target.value),
                        },
                      })
                    }
                  />
                </label>
                <label>
                  Maximum output tokens
                  <input
                    type="number"
                    min={1}
                    required
                    value={editing.capabilities.maxOutput}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        capabilities: {
                          ...editing.capabilities,
                          maxOutput: Number(e.target.value),
                        },
                      })
                    }
                  />
                </label>
              </div>
            </div>
            <details>
              <summary>Estimated pricing · optional</summary>
              <div className="form-grid">
                <label>
                  Input USD / 1M tokens
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={editing.inputPrice ?? ""}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        inputPrice:
                          e.target.value === "" ? null : Number(e.target.value),
                      })
                    }
                  />
                </label>
                <label>
                  Output USD / 1M tokens
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={editing.outputPrice ?? ""}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        outputPrice:
                          e.target.value === "" ? null : Number(e.target.value),
                      })
                    }
                  />
                </label>
              </div>
            </details>
            <div className="modal-actions">
              <div className="inline-flex">
                {data.providers.some((p) => p.config.id === editing.id) && (
                  <>
                    <button
                      type="button"
                      className="button danger subtle"
                      disabled={!!busy}
                      onClick={() =>
                        run("delete", async () => {
                          await api("provider.delete", { id: editing.id });
                          setEditing(null);
                          await refresh();
                          notify("Provider and stored key removed.");
                        })
                      }
                    >
                      <Trash2 size={14} />
                      Remove
                    </button>
                    <button
                      type="button"
                      className="button"
                      disabled={!!busy}
                      onClick={() =>
                        run("test", async () => {
                          const result = await api<{ response: string }>(
                            "provider.test",
                            { id: editing.id },
                          );
                          notify(
                            `Saved configuration connected: ${result.response.slice(0, 80)}`,
                          );
                        })
                      }
                    >
                      {busy === "test" ? <Busy /> : <Cable size={14} />}Test
                      saved
                    </button>
                    <button
                      type="button"
                      className="button"
                      disabled={!!busy}
                      onClick={() =>
                        run("models", async () => {
                          const list = await api<string[]>("provider.models", {
                            id: editing.id,
                          });
                          setModels(list);
                          notify(
                            `${list.length} model IDs discovered from saved connection.`,
                          );
                        })
                      }
                    >
                      {busy === "models" ? <Busy /> : null}Discover
                    </button>
                  </>
                )}
              </div>
              <button
                className="button primary"
                type="submit"
                disabled={!!busy}
              >
                {busy === "save" ? <Busy /> : <KeyRound size={14} />}Save
                connection
              </button>
            </div>
            <p className="fineprint">
              Connection tests use the saved configuration and may incur a small
              API charge. Save changes before testing.
            </p>
          </form>
        </Modal>
      )}
    </div>
  );
}
