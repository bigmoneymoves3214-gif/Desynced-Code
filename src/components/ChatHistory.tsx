import { useState } from "react";
import { api } from "../lib/api";
import type { Session } from "../lib/types";
import { Modal } from "./ui";
import { GitFork, RotateCcw } from "../lib/icons";

type Preview = {
  token: string;
  messages: number;
  paths: string[];
  warning?: string;
};
export function ChatHistory({
  id,
  message,
  active,
  onChange,
  notify,
  branchLabel = "Branch",
}: {
  branchLabel?: string;
  id: string;
  message: string;
  active: boolean;
  onChange: (branch?: Session, draft?: string) => Promise<void>;
  notify: (s: string, error?: boolean) => void;
}) {
  const [step, setStep] = useState<"" | "choose" | "confirm">("");
  const [preview, setPreview] = useState<Preview>();
  const [files, setFiles] = useState(false);
  const [busy, setBusy] = useState(false);
  async function act(mode: "branch" | "preview" | "revert") {
    setBusy(true);
    try {
      const value = await api<Preview | Session | { draft: string }>(
        "chat.history",
        {
          id,
          message,
          mode,
          files,
          token: preview?.token,
        },
      );
      if (mode === "preview") {
        setPreview(value as Preview);
        setFiles(false);
        setStep("choose");
      } else {
        setStep("");
        await onChange(
          mode === "branch" ? (value as Session) : undefined,
          mode === "revert" ? (value as { draft: string }).draft : undefined,
        );
      }
    } catch (e) {
      notify(String(e), true);
      setStep("");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <span className="history-buttons">
        <button
          className="history-branch"
          aria-label="Branch chat from here"
          title="Branch chat from here"
          disabled={busy}
          onClick={() => void act("branch")}
        >
          <GitFork size={14} />
          <span>{branchLabel}</span>
        </button>
        <button
          className="icon-button"
          aria-label="Revert to this message"
          title={
            active ? "Wait for this run to finish" : "Revert to this message"
          }
          disabled={busy || active}
          onClick={() => void act("preview")}
        >
          <RotateCcw size={14} />
        </button>
      </span>
      {(step === "choose" || step === "confirm") && preview && (
        <Modal
          className="history-modal"
          title={
            step === "confirm"
              ? "Revert chat and file changes?"
              : "Revert to this message?"
          }
          close={() => {
            if (!busy) setStep("");
          }}
        >
          <div className="history-modal-body">
            <p>
              {step === "confirm"
                ? "Are you sure you want to remove this message and everything after it, and undo the tracked changes made since this point?"
                : `Remove this message and everything after it (${preview.messages} messages). Its text will return to the message box for you to edit or resend. Queued prompts and the chat goal will be cleared.`}
            </p>
            {step === "choose" && !!preview.paths.length && (
              <label className="restore-option">
                <input
                  type="checkbox"
                  checked={files}
                  disabled={!!preview.warning}
                  onChange={(e) => setFiles(e.target.checked)}
                />{" "}
                Also undo tracked workspace changes
              </label>
            )}
            {files && (
              <p>
                Only recorded workspace file edits can be restored. External
                actions and untracked changes are outside this restore point.
              </p>
            )}
            {preview.warning && <p role="status">{preview.warning}</p>}
            {files && (
              <ul className="restore-files">
                {preview.paths.map((path) => (
                  <li key={path}>{path}</li>
                ))}
              </ul>
            )}
          </div>
          <div className="modal-actions">
            <button
              className="button"
              disabled={busy}
              onClick={() => setStep("")}
            >
              Cancel
            </button>
            <button
              className="button danger"
              disabled={busy}
              onClick={() =>
                files && step === "choose"
                  ? setStep("confirm")
                  : void act("revert")
              }
            >
              {step === "confirm"
                ? "Revert chat and files"
                : files
                  ? "Review file revert"
                  : "Revert chat"}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
