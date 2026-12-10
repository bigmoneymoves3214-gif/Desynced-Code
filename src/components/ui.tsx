import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X, LoaderCircle } from "../lib/icons";
export function Mark({ small = false }: { small?: boolean }) {
  return (
    <span className={`brand-mark ${small ? "small" : ""}`} aria-hidden="true">
      <svg viewBox="0 0 36 40" fill="currentColor">
        <path d="M7 5h11l9 9v5h-6v-2l-5-5h-3v12h4l4-4h6v4l-9 9H7z" />
      </svg>
    </span>
  );
}
export function Modal({
  title,
  subtitle,
  children,
  close,
  wide = false,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
}) {
  const latestClose = useRef(close);
  latestClose.current = close;
  const dialog = useRef<HTMLElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const key = (e: KeyboardEvent) => {
      if (
        Array.from(document.querySelectorAll('[role="dialog"]')).at(-1) !==
        dialog.current
      )
        return;
      if (
        e.defaultPrevented ||
        document.querySelector("[data-radix-popper-content-wrapper]")
      )
        return;
      if (e.key === "Escape") latestClose.current();
      if (e.key === "Tab") {
        const items = [
          ...dialog.current!.querySelectorAll<HTMLElement>(
            '[role="dialog"] button:not(:disabled), [role="dialog"] input, [role="dialog"] select, [role="dialog"] textarea',
          ),
        ];
        const first = items[0],
          last = items.at(-1);
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", key);
    const initial =
      dialog.current?.querySelector<HTMLElement>(
        "input:not(:disabled):not([type=hidden]),textarea:not(:disabled)",
      ) || dialog.current?.querySelector<HTMLElement>("button");
    initial?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("keydown", key);
      before?.focus();
    };
  }, []);
  return createPortal(
    <div
      className="modal-scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <section
        ref={dialog}
        className={`modal ${wide ? "wide" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button
            className="icon-button"
            onClick={close}
            aria-label="Close dialog"
          >
            <X size={18} />
          </button>
        </header>
        {children}
      </section>
    </div>,
    document.body,
  );
}
export function Empty({
  icon,
  title,
  body,
  action,
}: {
  icon: ReactNode;
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon">{icon}</div>
      <h3>{title}</h3>
      <p>{body}</p>
      {action}
    </div>
  );
}
export function Busy({ children }: { children?: ReactNode }) {
  return (
    <span className="inline-flex">
      <LoaderCircle size={15} className="spin" />
      {children}
    </span>
  );
}
export function Badge({
  children,
  tone = "",
}: {
  children: ReactNode;
  tone?: string;
}) {
  return <span className={`badge ${tone}`}>{children}</span>;
}
