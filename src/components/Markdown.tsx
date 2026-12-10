import { copyText } from "../lib/clipboard";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Copy, Check } from "../lib/icons";
import { useState, isValidElement, type ReactElement } from "react";
import { Highlight } from "../lib/highlight";
export function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ children, href }) => (
            <a
              href={href?.startsWith("https://") ? href : undefined}
              target="_blank"
              rel="noreferrer"
            >
              {children}
            </a>
          ),
          img: () => <span className="muted">[External image omitted]</span>,
          pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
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
