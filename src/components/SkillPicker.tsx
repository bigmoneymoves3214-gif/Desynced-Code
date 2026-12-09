import { useEffect, useRef, useState } from "react";
import { BookOpen, Check, ChevronDown, LoaderCircle } from "../lib/icons";
import { api, native } from "../lib/api";
const raw = import.meta.glob("../../skills/*.md", {
  eager: true,
  query: "?raw",
  import: "default",
}) as Record<string, string>;
export const selectableSkills = Object.entries(raw)
  .map(([path, body]) => ({
    id: path.split("/").at(-1)!.replace(".md", ""),
    name: /name: (.+)/.exec(body)?.[1] || path,
  }))
  .sort((a, b) =>
    a.id === "computer-use"
      ? -1
      : b.id === "computer-use"
        ? 1
        : a.name.localeCompare(b.name),
  );
export function SkillPicker({
  selected,
  disabled,
  busy,
  change,
  notify,
  target,
  vision,
}: {
  selected: string[];
  disabled: boolean;
  busy: boolean;
  change: (ids: string[]) => Promise<void>;
  notify: (s: string, error?: boolean) => void;
  target: string;
  vision: boolean;
}) {
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const [access, setAccess] = useState<{
    platform: string;
    screenCapture: boolean | null;
    accessibility: boolean | null;
  } | null>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        ref.current?.querySelector("button")?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    if (native)
      void api<typeof access>("computer.status")
        .then(setAccess)
        .catch(() => setAccess(null));
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  return (
    <div className="skill-picker" ref={ref}>
      <button
        type="button"
        className={`composer-skills ${selected.length ? "selected" : ""}`}
        aria-label="Choose agent skills"
        aria-expanded={open}
        aria-controls="composer-skill-options"
        disabled={disabled || busy}
        onClick={() => setOpen(!open)}
      >
        {busy ? (
          <LoaderCircle size={14} className="spin" />
        ) : (
          <BookOpen size={14} />
        )}
        <span>Skills{selected.length ? ` · ${selected.length}` : ""}</span>
        <ChevronDown size={11} />
      </button>
      {open && (
        <section
          className="skill-popover"
          id="composer-skill-options"
          aria-label="Agent skills"
        >
          <header>
            <strong>Skills</strong>
            <span>Selected for this chat</span>
          </header>
          <input
            aria-label="Find a skill"
            placeholder="Find a skill…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="skill-options">
            {selectableSkills
              .filter((s) => s.name.toLowerCase().includes(query.toLowerCase()))
              .map((s) => (
                <label key={s.id} className="skill-option">
                  <input
                    type="checkbox"
                    checked={selected.includes(s.id)}
                    disabled={busy}
                    onChange={() =>
                      void change(
                        selected.includes(s.id)
                          ? selected.filter((id) => id !== s.id)
                          : [...selected, s.id],
                      )
                    }
                  />
                  <div>
                    <strong>{s.name}</strong>
                    {s.id === "computer-use" && (
                      <span>
                        Screenshots, mouse and keyboard · {target}
                        {!vision ? " · vision model required" : ""}
                      </span>
                    )}
                  </div>
                  {selected.includes(s.id) && <Check size={14} />}
                </label>
              ))}
          </div>
          <footer>
            Other references still load automatically when relevant.
            {selected.includes("computer-use") && (
              <>
                <p>
                  Computer Use sends screenshots to your selected model and
                  saves them in local chat history.
                </p>
                {target !== "This computer" ? (
                  <p>Log in and unlock the configured Windows guest account.</p>
                ) : (
                  access?.platform === "macos" && (
                    <div className="computer-access">
                      {[
                        ["screen", "Screen Recording", access.screenCapture],
                        [
                          "accessibility",
                          "Accessibility",
                          access.accessibility,
                        ],
                      ].map(([kind, label, granted]) => (
                        <button
                          type="button"
                          className="button subtle"
                          key={String(kind)}
                          onClick={() =>
                            void api("computer.settings", { kind }).catch((e) =>
                              notify(String(e), true),
                            )
                          }
                        >
                          {granted ? <Check size={12} /> : null}
                          {String(label)}
                          {granted ? " enabled" : " settings…"}
                        </button>
                      ))}
                    </div>
                  )
                )}
              </>
            )}
          </footer>
        </section>
      )}
    </div>
  );
}
