import { api, native } from "../lib/api";

export function WebSearchResults({
  results,
  notify,
}: {
  results: unknown[];
  notify: (message: string, error?: boolean) => void;
}) {
  if (!results.length)
    return <p className="activity-note">No matching web pages.</p>;
  return (
    <ol className="web-sources" aria-label="Web search results">
      {results.map((entry, index) => {
        const row = entry as Record<string, unknown> | null;
        if (
          !row ||
          typeof row.title !== "string" ||
          typeof row.url !== "string"
        )
          return null;
        let url: URL;
        try {
          url = new URL(row.url);
        } catch {
          return null;
        }
        if (
          !["https:", "http:"].includes(url.protocol) ||
          url.username ||
          url.password
        )
          return null;
        return (
          <li key={index}>
            <a
              className="chat-link"
              href={url.href}
              title={url.href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event) => {
                if (!native) return;
                event.preventDefault();
                void api("link.open", { href: url.href }).catch((error) =>
                  notify(String(error), true),
                );
              }}
            >
              {row.title}
            </a>{" "}
            <span>{url.hostname}</span>
            {typeof row.snippet === "string" && <div>{row.snippet}</div>}
          </li>
        );
      })}
    </ol>
  );
}
