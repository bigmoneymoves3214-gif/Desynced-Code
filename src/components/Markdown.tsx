import { native, api } from "../lib/api";
import { phoneRequest, remote } from "../lib/dispatch";
import { Modal } from "./ui";
import { copyText } from "../lib/clipboard";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Copy, Check } from "../lib/icons";
import { memo, useState, isValidElement, type ReactElement } from "react";
import { Highlight } from "../lib/highlight";
function target(raw: string) {
  if (/^https?:\/\//i.test(raw)) return { web: true, path: raw };
  if (
    !raw ||
    raw.startsWith("#") ||
    raw.startsWith("//") ||
    raw.startsWith("\\\\")
  )
    return null;
  try {
    let path = raw;
    if (/^file:/i.test(raw)) {
      const url = new URL(raw);
      if (url.host && url.host !== "localhost") return null;
      path = url.pathname.replace(/^\/([A-Za-z]:\/)/, "$1");
    } else if (
      /^[A-Za-z][A-Za-z0-9+.-]*:/.test(raw) &&
      !/^[A-Za-z]:[\\/]/.test(raw)
    )
      return null;
    path = decodeURIComponent(path).replace(
      /(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?)$/,
      "",
    );
    return { web: false, path };
  } catch {
    return null;
  }
}
export const Markdown = memo(function Markdown({
  text,
  projectId,
  sessionId,
}: {
  text: string;
  projectId?: string;
  sessionId?: string;
}) {
  const [preview, setPreview] = useState<{
    title: string;
    body: string;
  } | null>(null);
  async function follow(link: { web: boolean; path: string }) {
    try {
      if (native) {
        await api("link.open", { href: link.path, projectId });
      } else if (remote && sessionId) {
        const result = await phoneRequest<{
          text?: string;
          entries?: string[];
        }>(`chats/${encodeURIComponent(sessionId)}/link`, { href: link.path });
        setPreview({
          title: link.path,
          body: result.text ?? result.entries?.join("\n") ?? "",
        });
      }
    } catch (e) {
      setPreview({ title: link.path, body: String(e) });
    }
  }
  return (
    <div className="markdown">
      <ReactMarkdown
        urlTransform={(s) => (target(s) ? s : "")}
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ children, href }) => {
            const link = target(href || "");
            if (!link || (!link.web && !projectId)) return <>{children}</>;
            if (link.web && !native)
              return (
                <a
                  className="chat-link"
                  href={link.path}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {children}
                </a>
              );
            return (
              <button
                className="chat-link"
                title={link.path}
                onClick={() => void follow(link)}
              >
                {children}
              </button>
            );
          },
          img: () => <span className="muted">[External image omitted]</span>,
          pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
        }}
      >
        {text}
      </ReactMarkdown>
      {preview && (
        <Modal title={preview.title} close={() => setPreview(null)}>
          <pre className="link-preview">{preview.body}</pre>
        </Modal>
      )}
    </div>
  );
});
function CodeBlock({ children }: { children: React.ReactNode }) {
  const [copied, setCopied] = useState(false),
    [copyError, setCopyError] = useState("");
  const child = isValidElement(children)
    ? (children as ReactElement<{ className?: string; children?: string }>)
    : null;
  const language = child?.props.className?.replace("language-", "") || "";
  const text =
    typeof child?.props.children === "string" ? child.props.children : "";
  return (
    <div className="code-block">
      <div className="code-block-label">{language || "text"}</div>
      <button
        aria-label="Copy code"
        onClick={async (e) => {
          const text =
            e.currentTarget.parentElement?.querySelector("pre")?.textContent ||
            "";
          try {
            await copyText(text);
            setCopyError("");
          } catch (e) {
            setCopyError(String(e));
            return;
          }
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? <Check size={14} /> : <Copy size={14} />}
      </button>
      {copyError && <span role="alert">{copyError}</span>}
      <pre>
        {text ? (
          <code>
            <Highlight text={text} language={language} />
          </code>
        ) : (
          children
        )}
      </pre>
    </div>
  );
}
