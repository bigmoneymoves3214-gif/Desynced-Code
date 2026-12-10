import { useId } from "react";
import type { Message } from "../lib/types";

function compactTokens(n: number) {
  return n >= 1000 ? Math.round(n / 1000) + "k" : String(n);
}

export function contextUsage(messages: Message[], pendingChars: number) {
  let extra = pendingChars;
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.usage.inputTokens > 0) {
      return {
        used:
          message.usage.inputTokens +
          message.usage.outputTokens +
          Math.ceil(extra / 3),
        estimated: extra > 0,
      };
    }
    extra += message.content.length;
    if (message.toolCalls.length)
      extra += JSON.stringify(message.toolCalls).length;
  }
  return { used: Math.ceil(extra / 3), estimated: extra > 0 };
}

export function ContextMeter({
  used,
  limit,
  open,
  estimated = false,
}: {
  used: number;
  limit?: number;
  open: () => void;
  estimated?: boolean;
}) {
  const tip = useId();
  const fraction = limit ? Math.min(1, used / limit) : 0;
  const label = limit
    ? (estimated ? "≈" : "") + compactTokens(used) + "/" + compactTokens(limit)
    : "Context window unknown";
  return (
    <span className="context-meter">
      <button
        type="button"
        aria-label="Open context details"
        aria-describedby={tip}
        aria-controls="session-context"
        onClick={open}
      >
        <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true">
          <circle
            cx="10"
            cy="10"
            r="7"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.25"
          />
          <circle
            cx="10"
            cy="10"
            r="3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="7"
            pathLength="1"
            strokeDasharray={`${fraction} 1`}
            transform="rotate(-90 10 10)"
          />
        </svg>
      </button>
      <span className="context-tip" id={tip} role="tooltip">
        {label}
      </span>
    </span>
  );
}
