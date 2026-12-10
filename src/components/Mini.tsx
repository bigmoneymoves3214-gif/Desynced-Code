import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, native } from "../lib/api";
import { Choice } from "./Choice";
import { Mark } from "./ui";
import { X } from "../lib/icons";
type Prefs = {
  visibility: string;
  corner: string;
  alwaysOnTop: boolean;
  shortcut: string;
};
export function MiniSettings({
  notify,
}: {
  notify: (s: string, error?: boolean) => void;
}) {
  const [p, setP] = useState<Prefs>();
  const [shortcut, setShortcut] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (native)
      api<Prefs>("mini.get")
        .then((v) => {
          setP(v);
          setShortcut(v.shortcut);
        })
        .catch((e) => notify(String(e), true));
  }, [notify]);
  async function save(change: Partial<Prefs>) {
    if (!p) return;
    setBusy(true);
    try {
      setP(await api<Prefs>("mini.save", { ...p, ...change }));
    } catch (e) {
      notify(String(e), true);
    } finally {
      setBusy(false);
    }
  }
  if (!p) return null;
  return (
    <section className="mini-settings">
      <h2>Mini</h2>
      <label className="setting-row">
        <span>Visibility</span>
        <Choice
          aria-label="Mini visibility"
          value={p.visibility}
          disabled={busy}
          onValueChange={(v) => void save({ visibility: v })}
        >
          <option value="off">Off</option>
          <option value="always">Always visible</option>
          <option value="on-demand">On demand</option>
        </Choice>
      </label>
      {p.visibility !== "off" && (
        <>
          <label className="setting-row">
            <span>Screen corner</span>
            <Choice
              aria-label="Mini position"
              value={p.corner}
              disabled={busy}
              onValueChange={(v) => void save({ corner: v })}
            >
              {["bottom-right", "bottom-left", "top-right", "top-left"].map(
                (k) => (
                  <option key={k} value={k}>
                    {k.replace("-", " ")}
                  </option>
                ),
              )}
            </Choice>
          </label>
          <label className="setting-row">
            <span>Keep above other windows</span>
            <input
              type="checkbox"
              disabled={busy}
              checked={p.alwaysOnTop}
              onChange={(e) => void save({ alwaysOnTop: e.target.checked })}
            />
          </label>
          <form
            className="setting-row"
            onSubmit={(e) => {
              e.preventDefault();
              void save({ shortcut: shortcut.trim() });
            }}
          >
            <label htmlFor="mini-shortcut">Global shortcut</label>
            <input
              id="mini-shortcut"
              value={shortcut}
              placeholder="CommandOrControl+Shift+M"
              onChange={(e) => setShortcut(e.target.value)}
            />
            <button
              className="button"
              disabled={busy || shortcut === p.shortcut}
            >
              Save
            </button>
          </form>
          <div className="history-actions">
            <button
              className="button"
              onClick={() =>
                api("mini.show").catch((e) => notify(String(e), true))
              }
            >
              Show Mini
            </button>
            <button
              className="button"
              onClick={() =>
                api("mini.hide").catch((e) => notify(String(e), true))
              }
            >
              Tuck away
            </button>
          </div>
        </>
      )}
    </section>
  );
}
export function MiniWindow() {
  const [state, setState] = useState({ title: "Desynced", status: "Ready" });
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true,
      sequence = 0;
    async function refresh() {
      const n = ++sequence;
      try {
        const v = await api<typeof state>("mini.snapshot");
        if (live && n === sequence) setState(v);
      } catch (e) {
        if (live) setError(String(e));
      }
    }
    const sub = listen("mini-changed", refresh);
    void sub.then(refresh).catch((e) => {
      if (live) setError(String(e));
    });
    return () => {
      live = false;
      void sub.then((stop) => stop()).catch(() => {});
    };
  }, []);
  return (
    <main className="mini-window">
      <button
        className="mini-chat"
        aria-label={"Open " + state.title}
        onClick={() => api("mini.open").catch((e) => setError(String(e)))}
      >
        <Mark small />
        <span>
          <strong>{state.title}</strong>
          <small>{error || state.status}</small>
        </span>
      </button>
      <button
        className="icon-button"
        aria-label="Tuck away Mini"
        onClick={() => api("mini.hide").catch((e) => setError(String(e)))}
      >
        <X size={14} />
      </button>
    </main>
  );
}
