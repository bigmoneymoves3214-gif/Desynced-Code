import { useEffect, useState } from "react";
import { api, native } from "../lib/api";
import { Choice } from "./Choice";
import { Plus, X } from "../lib/icons";
type Server = { language: string; command: string; args: string[] };
const languages = [
  ["cpp", "C++ / headers", "clangd"],
  ["c", "C", "clangd"],
  ["rust", "Rust", "rust-analyzer"],
  ["typescript", "TypeScript", "typescript-language-server"],
  ["typescriptreact", "TSX", "typescript-language-server"],
  ["javascriptreact", "JavaScript / JSX", "typescript-language-server"],
  ["python", "Python", "pyright-langserver"],
];
export function CodeIntelligenceSettings({
  notify,
}: {
  notify: (s: string, error?: boolean) => void;
}) {
  const [servers, setServers] = useState<Server[]>([]);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    if (native)
      api<Server[]>("code.lsp")
        .then((value) => {
          if (active) {
            setServers(value);
            setReady(true);
          }
        })
        .catch((e) => notify(String(e), true));
    return () => {
      active = false;
    };
  }, [notify]);
  const update = (i: number, change: Partial<Server>) =>
    setServers((old) => old.map((s, n) => (n === i ? { ...s, ...change } : s)));
  return (
    <section className="form code-settings">
      <h1>Code intelligence</h1>
      <p>
        AST symbol maps work automatically for C/C++, Rust,
        TypeScript/JavaScript and Python. Open a project’s Repository map to
        browse declarations, or ask the agent to map the code.
      </p>
      <h2>Language servers</h2>
      <p>
        Configure an installed language server for semantic definitions and
        references. Servers run locally under the chat’s permission mode. For
        clangd, provide your project’s compile_commands.json; Rust needs a Cargo
        workspace. Each navigation request starts and closes its server, with a
        45-second timeout.
      </p>
      {!native ? (
        <p>Configure servers in the desktop app.</p>
      ) : (
        <>
          {servers.map((server, i) => (
            <fieldset className="form language-server" key={i} disabled={busy}>
              <legend>Server {i + 1}</legend>
              <label>
                Language
                <Choice
                  aria-label="Server language"
                  value={server.language}
                  onValueChange={(value) => {
                    const preset = languages.find((l) => l[0] === value)!;
                    update(i, {
                      language: value,
                      command: preset[2],
                      args:
                        preset[2] === "typescript-language-server" ||
                        preset[2] === "pyright-langserver"
                          ? ["--stdio"]
                          : [],
                    });
                  }}
                >
                  {languages.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Choice>
              </label>
              <label>
                Executable
                <input
                  value={server.command}
                  onChange={(e) => update(i, { command: e.target.value })}
                  placeholder="Absolute executable path or installed command"
                />
              </label>
              <label>
                Arguments — one per line
                <textarea
                  rows={2}
                  value={server.args.join("\n")}
                  onChange={(e) =>
                    update(i, { args: e.target.value.split("\n") })
                  }
                />
              </label>
              <button
                className="button"
                onClick={() =>
                  setServers((old) => old.filter((_, n) => n !== i))
                }
              >
                <X size={14} />
                Remove server
              </button>
            </fieldset>
          ))}
          <div className="modal-actions">
            <button
              className="button"
              disabled={!ready || busy || servers.length >= languages.length}
              onClick={() => {
                const preset = languages.find(
                  (l) => !servers.some((s) => s.language === l[0]),
                )!;
                setServers((old) => [
                  ...old,
                  {
                    language: preset[0],
                    command: preset[2],
                    args:
                      preset[2].endsWith("langserver") ||
                      preset[2] === "typescript-language-server"
                        ? ["--stdio"]
                        : [],
                  },
                ]);
              }}
            >
              <Plus size={14} />
              Add server
            </button>
            <button
              className="button primary"
              disabled={!ready || busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await api("code.lsp", {
                    servers: servers.map((s) => ({
                      ...s,
                      args: s.args.filter(Boolean),
                    })),
                  });
                  notify("Language servers saved.");
                } catch (e) {
                  notify(String(e), true);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Save servers
            </button>
          </div>
        </>
      )}
    </section>
  );
}
type MapResult = {
  symbols: {
    path: string;
    symbol: { name: string; kind: string; line: number };
    parseErrors: boolean;
  }[];
  filesScanned: number;
  cacheHits: number;
  limited: boolean;
  skippedFiles: number;
};
export function RepositoryMap({
  id,
  notify,
}: {
  id: string;
  notify: (s: string, error?: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<MapResult>();
  const [busy, setBusy] = useState(false);
  return (
    <details className="form-section">
      <summary>Repository map</summary>
      <p>
        Search syntax-based declarations. Files are checked for changes on every
        scan. This view does not start a language server.
      </p>
      <label>
        Symbol or path
        <input
          maxLength={200}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Function, class or source path"
        />
      </label>
      <button
        className="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            setResult(await api<MapResult>("code.map", { id, query }));
          } catch (e) {
            notify(String(e), true);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Indexing…" : "Search symbols"}
      </button>
      {result && (
        <>
          <p className="fineprint">
            {result.filesScanned} files · {result.cacheHits} cached ·{" "}
            {result.skippedFiles} skipped
            {result.limited ? " · Results limited; narrow your query" : ""}
          </p>
          <div style={{ maxHeight: 320, overflow: "auto" }}>
            {result.symbols.map((s, i) => (
              <div key={i}>
                <button
                  className="button"
                  onClick={() =>
                    void api("link.open", {
                      projectId: id,
                      href: s.path,
                    }).catch((e) => notify(String(e), true))
                  }
                >
                  {s.symbol.name} · {s.path}:{s.symbol.line}
                </button>
                {s.parseErrors && (
                  <span className="fineprint"> Partial parse</span>
                )}
              </div>
            ))}
          </div>
          {!result.symbols.length && (
            <p>No matching declarations in the supported files scanned.</p>
          )}
        </>
      )}
    </details>
  );
}
