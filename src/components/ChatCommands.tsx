import { UnknownCheatsIcon } from "./McpBrand";
import type { Bootstrap, ChatControls, AgentEvent } from "../lib/types";
import { remote } from "../lib/dispatch";
import { X } from "../lib/icons";
export const commands = [
  ["compact", "Summarize older context and keep the chat history"],
  ["goal", "Set or manage the chat objective"],
  ["mcp", "Show MCP connections"],
  ["agents", "Show reviewers"],
  ["status", "Show context and session details"],
  ["new", "Start a new chat"],
  ["help", "List chat commands"],
] as const;
export function ControlsPanel({
  panel,
  close,
  data,
  controls,
  events,
  manage,
  select,
}: {
  panel: string;
  close: () => void;
  data: Bootstrap;
  controls?: ChatControls;
  events: AgentEvent[];
  manage: () => void;
  select: (text: string) => void;
}) {
  const reviews = new Map(
    events
      .filter((e) => e.kind === "subagent")
      .map((e) => [String(e.data.id), e.data]),
  );
  return (
    <section className="command-panel" aria-label={panel + " details"}>
      <header>
        <strong>
          {
            {
              goal: "Chat goal",
              mcp: "MCP servers",
              agents: "Subagents",
              help: "Chat commands",
            }[panel]
          }
        </strong>
        <button
          className="icon-button"
          onClick={close}
          aria-label="Close command details"
        >
          <X size={14} />
        </button>
      </header>
      {panel === "help" &&
        commands.map(([name, desc]) => (
          <button key={name} onClick={() => select("/" + name + " ")}>
            <b>/{name}</b> {desc}
          </button>
        ))}
      {panel === "goal" && (
        <>
          <p>
            {controls?.goal
              ? `${controls.goal.status} · ${controls.goal.text}`
              : "Set an objective with /goal followed by the outcome."}
          </p>
          {controls?.goal?.evidence && <p>{controls.goal.evidence}</p>}
          {controls?.goal && (
            <small>/goal pause · /goal resume · /goal clear</small>
          )}
        </>
      )}
      {panel === "mcp" && (
        <>
          {data.servers.length ? (
            data.servers.map((s) => (
              <p key={s.id}>
                {s.id === "uc-forum" && <UnknownCheatsIcon />} {s.name}{" "}
                <small>
                  {data.connectedServers.includes(s.id)
                    ? "Connected"
                    : "Offline"}
                </small>
              </p>
            ))
          ) : (
            <p>No MCP servers configured.</p>
          )}
          {!remote && <button onClick={manage}>Manage servers</button>}
        </>
      )}
      {panel === "agents" && (
        <>
          {reviews.size ? (
            [...reviews.values()].map((r) => (
              <p key={String(r.id)}>
                {String(r.task)} <small>{String(r.status)}</small>
              </p>
            ))
          ) : (
            <p>
              No reviewers have run in this chat. Ask the agent for an
              independent review or a test plan.
            </p>
          )}
        </>
      )}
    </section>
  );
}
