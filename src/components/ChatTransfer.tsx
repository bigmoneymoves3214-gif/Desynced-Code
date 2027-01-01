import { useState } from "react";
import { api, chooseDirectory } from "../lib/api";
import type { Bootstrap, Project, Session } from "../lib/types";
import { Download, FolderOpen, Upload } from "../lib/icons";
import { Choice } from "./Choice";
import { Busy, Modal } from "./ui";

export interface FilePreview {
  path: string;
  digest: string;
  title: string;
  model: string;
  project: string;
  excerpt: string | null;
  messages: number;
  changes: number;
  images: number;
}

export function ChatTransfer({
  item,
  data,
  currentProject,
  currentProvider,
  close,
  refresh,
  notify,
  onImport,
}: {
  item: Session | FilePreview;
  data: Bootstrap;
  currentProject: string;
  currentProvider: string;
  close: () => void;
  refresh: () => Promise<void>;
  notify: (message: string, error?: boolean) => void;
  onImport: (session: Session) => void;
}) {
  const file = "digest" in item ? item : null;
  const projects = data.projects.filter((p) => p.name === file?.project);
  const providers = data.providers.filter((p) => p.hasKey);
  const [project, setProject] = useState(
    projects.length === 1 ? projects[0].id : currentProject,
  );
  const [provider, setProvider] = useState(
    providers.find((p) => p.config.model === item.model)?.config.id ??
      providers.find((p) => p.config.id === currentProvider)?.config.id ??
      providers[0]?.config.id ??
      "",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  const browse = async () => {
    const path = await chooseDirectory();
    if (!path) return;
    const added = await api<Project>("project.add", { path });
    await refresh();
    setProject(added.id);
  };
  const submit = async () => {
    if ("id" in item) {
      if (await api<boolean | null>("chatFile.export", { id: item.id })) {
        close();
        notify("Chat exported.");
      }
      return;
    }
    const chat = await api<Session>("chatFile.import", {
      path: item.path,
      digest: item.digest,
      projectId: project,
      providerId: provider,
    });
    close();
    try {
      await refresh();
      onImport(chat);
    } catch {
      notify("Chat imported. Reopen Desynced to refresh the chat list.", true);
    }
  };
  return (
    <Modal
      title={file ? "Import chat" : "Export chat"}
      close={() => {
        if (!busy) close();
      }}
    >
      <div className="form chat-transfer">
        <div className="transfer-summary">
          <strong>{item.title || "Untitled chat"}</strong>
          {file && (
            <>
              <p>
                {file.project} · {file.model}
              </p>
              <p>
                {file.messages} messages · {file.changes} edits · {file.images}{" "}
                images
              </p>
              {file.excerpt && <blockquote>{file.excerpt}</blockquote>}
            </>
          )}
        </div>
        {file ? (
          <>
            <label>
              Local project
              <div className="transfer-project">
                <Choice
                  aria-label="Local project"
                  value={project}
                  onValueChange={setProject}
                  disabled={busy}
                >
                  <option value="">Choose a project</option>
                  {data.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Choice>
                <button
                  className="button"
                  disabled={busy}
                  type="button"
                  aria-label="Open project folder"
                  title="Open project folder"
                  onClick={() => void run(browse)}
                >
                  <FolderOpen size={15} />
                </button>
              </div>
              <span className="muted">
                {data.projects.find((p) => p.id === project)?.path}
              </span>
            </label>
            <label>
              Continue with
              <Choice
                aria-label="Continue with"
                value={provider}
                onValueChange={setProvider}
                disabled={busy}
              >
                <option value="">Choose a model</option>
                {providers.map(({ config: p }) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.model}
                  </option>
                ))}
              </Choice>
            </label>
            {!providers.length && (
              <p role="alert">
                Configure a model in Settings before importing.
              </p>
            )}
            <p>
              Import only files you trust. This creates a new chat with
              read-only edits. Nothing runs or changes in your project. When you
              send a message, your chosen provider can receive the imported
              history.
            </p>
          </>
        ) : (
          <>
            <p>
              Save messages, tool results, screenshots and edit history in one
              .desyncedchat file. Move project files and linked attachments
              separately.
            </p>
            <p>
              The file is unencrypted. Saved account keys stay here, but chat
              content and code may contain secrets.
            </p>
          </>
        )}
        {error && (
          <p className="error-inline" role="alert">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button className="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button
            className="button primary"
            disabled={busy || Boolean(file && (!project || !provider))}
            onClick={() => void run(submit)}
          >
            {busy ? (
              <Busy />
            ) : file ? (
              <Upload size={14} />
            ) : (
              <Download size={14} />
            )}
            {file ? "Import as new chat" : "Save chat file"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
