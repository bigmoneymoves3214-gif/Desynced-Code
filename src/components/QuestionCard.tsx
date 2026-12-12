import { useState } from "react";
import { api } from "../lib/api";
import { CircleHelp } from "../lib/icons";
import type { UserQuestion } from "../lib/types";

export function QuestionCard({
  request,
  sessionId,
  notify,
}: {
  request: UserQuestion;
  sessionId: string;
  notify: (message: string, error?: boolean) => void;
}) {
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState(() => request.questions.map(() => ""));
  const [custom, setCustom] = useState(() =>
    request.questions.map((q) => !q.options?.length),
  );
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const item = request.questions[index];
  const last = index === request.questions.length - 1;
  const update = (value: string, customAnswer: boolean) => {
    setAnswers((old) => old.map((answer, i) => (i === index ? value : answer)));
    setCustom((old) =>
      old.map((answer, i) => (i === index ? customAnswer : answer)),
    );
  };
  async function resolve(values: string[] | null) {
    setBusy(true);
    try {
      await api("chat.answer", {
        id: sessionId,
        requestId: request.id,
        answers: values,
      });
      setSubmitted(true);
    } catch (error) {
      notify(String(error), true);
    } finally {
      setBusy(false);
    }
  }
  if (submitted) return null;
  return (
    <form
      className="agent-question"
      aria-label="Agent question"
      onSubmit={(event) => {
        event.preventDefault();
        if (busy || !answers[index].trim()) return;
        if (last) void resolve(answers);
        else setIndex(index + 1);
      }}
    >
      <header>
        <CircleHelp size={16} />
        <strong>{item.prompt}</strong>
        {request.questions.length > 1 && (
          <span>
            {index + 1} / {request.questions.length}
          </span>
        )}
      </header>
      <div className="question-options" key={index}>
        {item.options?.map((option) => (
          <label key={option.label}>
            <input
              type="radio"
              name={request.id}
              checked={!custom[index] && answers[index] === option.label}
              disabled={busy}
              onChange={() => update(option.label, false)}
            />
            <span>
              {option.label}
              {option.description && <small>{option.description}</small>}
            </span>
          </label>
        ))}
        {!!item.options?.length && (
          <label>
            <input
              type="radio"
              name={request.id}
              checked={custom[index]}
              disabled={busy}
              onChange={() => update("", true)}
            />
            <span>Type an answer</span>
          </label>
        )}
        {custom[index] && (
          <textarea
            aria-label="Your answer"
            placeholder="Your answer"
            value={answers[index]}
            maxLength={2000}
            rows={2}
            disabled={busy}
            onChange={(e) => update(e.target.value, true)}
          />
        )}
      </div>
      <footer>
        <button
          className="button"
          type="button"
          disabled={busy}
          onClick={() => void resolve(null)}
        >
          Skip questions
        </button>
        {index > 0 && (
          <button
            className="button"
            type="button"
            disabled={busy}
            onClick={() => setIndex(index - 1)}
          >
            Back
          </button>
        )}
        <button
          className="button primary"
          type="submit"
          disabled={busy || !answers[index].trim()}
        >
          {last ? "Send answers" : "Next"}
        </button>
      </footer>
    </form>
  );
}
