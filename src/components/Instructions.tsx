import { useEffect, useState } from "react";
import { api, native } from "../lib/api";
export function GlobalInstructions({
  notify,
}: {
  notify: (s: string, error?: boolean) => void;
}) {
  const [value, setValue] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    if (native)
      api<string>("instructions.global")
        .then((v) => {
          if (active) {
            setValue(v);
            setReady(true);
          }
        })
        .catch((e) => notify(String(e), true));
    return () => {
      active = false;
    };
  }, [notify]);
  return (
    <section className="form code-settings">
      <h1>Custom instructions</h1>
      <p>
        Personal defaults for every project. Project instructions and applicable
        AGENTS.md files can refine these defaults. Changes apply on the next
        run, including existing chats.
      </p>
      {!native ? (
        <p>Edit custom instructions in the desktop app.</p>
      ) : (
        <>
          <label>
            Global instructions
            <textarea
              rows={10}
              maxLength={8000}
              disabled={!ready || busy}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="Preferred language, coding style, testing expectations…"
            />
          </label>
          <p className="fineprint">
            {value.length.toLocaleString()}/8,000 characters. Repository
            guidance is loaded automatically from AGENTS.md or
            AGENTS.override.md. Configure project-specific instructions in
            Projects.
          </p>
          <button
            className="button primary"
            disabled={!ready || busy}
            onClick={async () => {
              setBusy(true);
              try {
                await api("instructions.global", { value });
                notify("Custom instructions saved.");
              } catch (e) {
                notify(String(e), true);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Saving…" : "Save instructions"}
          </button>
        </>
      )}
    </section>
  );
}
export function ProjectGuidance({ id }: { id: string }) {
  const [context, setContext] = useState<{
    files: string[];
    checks: string[];
    warnings: string[];
  }>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setContext(undefined);
    setError("");
    api<typeof context>("project.context", { id })
      .then((value) => {
        if (active) setContext(value);
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    return () => {
      active = false;
    };
  }, [id]);
  return (
    <details className="form-section">
      <summary>Repository instructions and checks</summary>
      {error ? (
        <p role="alert">{error}</p>
      ) : !context ? (
        <p>Loading…</p>
      ) : (
        <>
          <p>
            Loaded again for each run. Nested instructions apply to their
            directory and descendants; AGENTS.override.md replaces AGENTS.md in
            the same directory.
          </p>
          {context.files.length ? (
            <ul>
              {context.files.map((p) => (
                <li key={p}>
                  <code>{p}</code>
                </li>
              ))}
            </ul>
          ) : (
            <p>
              No AGENTS.md found. Add one in the project folder to share
              guidance with other coding tools.
            </p>
          )}
          <p>Detected checks (not run automatically):</p>
          {context.checks.length ? (
            <ul>
              {context.checks.map((c) => (
                <li key={c}>
                  <code>{c}</code>
                </li>
              ))}
            </ul>
          ) : (
            <p>No supported check commands detected.</p>
          )}
          {context.warnings.map((w) => (
            <p key={w} role="status">
              {w}
            </p>
          ))}
        </>
      )}
    </details>
  );
}
