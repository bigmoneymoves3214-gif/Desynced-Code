import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { listen } from "@tauri-apps/api/event";
import { api, native } from "../lib/api";
import { remote } from "../lib/dispatch";
import { LoaderCircle, Mic, Square } from "../lib/icons";

type Speech = {
  lang: string;
  continuous: boolean;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onresult:
    | ((event: {
        resultIndex: number;
        results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
      }) => void)
    | null;
  start(): void;
  stop(): void;
  abort(): void;
};
type DictationEvent = {
  id: string;
  kind: "ready" | "text" | "end" | "error";
  text: string;
};
type Recording = { stop: () => void; cancel: () => void };

export function DictationButton({
  scope,
  platform,
  input,
  setDraft,
  notify,
}: {
  scope: string;
  platform: string;
  input: RefObject<HTMLTextAreaElement | null>;
  setDraft: Dispatch<SetStateAction<string>>;
  notify: (message: string, error?: boolean) => void;
}) {
  const [state, setState] = useState<
    "off" | "starting" | "listening" | "finishing"
  >("off");
  const recording = useRef<Recording | null>(null);
  useEffect(() => {
    setState("off");
    return () => {
      recording.current?.cancel();
      recording.current = null;
    };
  }, [scope]);

  function toggle() {
    if (recording.current) {
      if (state === "starting") {
        recording.current.cancel();
        recording.current = null;
        setState("off");
      } else if (state === "listening") {
        setState("finishing");
        recording.current.stop();
      }
      return;
    }
    const original = input.current?.value ?? "";
    const start = input.current?.selectionStart ?? original.length;
    const end = input.current?.selectionEnd ?? start;
    let first = true;
    function insert(value: string) {
      const text = value.trim();
      if (!text) return;
      const useSelection = first;
      first = false;
      setDraft((current) => {
        const left =
          useSelection && current === original
            ? current.slice(0, start)
            : current;
        const right =
          useSelection && current === original ? current.slice(end) : "";
        return (
          left +
          (left && !/\s$/.test(left) ? " " : "") +
          text +
          (right && !/^\s/.test(right) ? " " : "") +
          right
        );
      });
    }
    function finish(handle: Recording, error?: string) {
      if (recording.current !== handle) return;
      recording.current = null;
      setState("off");
      if (error) notify(error, true);
    }

    if (native && !remote && (platform === "macos" || platform === "windows")) {
      const id = crypto.randomUUID();
      let unlisten: (() => void) | undefined;
      const handle: Recording = {
        stop: () =>
          void api("dictation.stop", { id }).catch((error) => {
            handle.cancel();
            finish(handle, String(error));
          }),
        cancel: () => {
          unlisten?.();
          void api("dictation.cancel", { id }).catch(() => {});
        },
      };
      recording.current = handle;
      setState("starting");
      void listen<DictationEvent>("dictation-event", ({ payload }) => {
        if (payload.id !== id || recording.current !== handle) return;
        if (payload.kind === "ready") setState("listening");
        else if (payload.kind === "text") insert(payload.text);
        else {
          unlisten?.();
          finish(handle, payload.kind === "error" ? payload.text : undefined);
        }
      })
        .then(async (stop) => {
          if (recording.current !== handle) {
            stop();
            return;
          }
          unlisten = stop;
          await api("dictation.start", { id });
          if (recording.current !== handle) handle.cancel();
        })
        .catch((error) => {
          unlisten?.();
          finish(handle, String(error));
        });
      return;
    }

    const host = window as Window & {
      SpeechRecognition?: new () => Speech;
      webkitSpeechRecognition?: new () => Speech;
    };
    const Recognizer = host.SpeechRecognition || host.webkitSpeechRecognition;
    if (!Recognizer) {
      input.current?.focus();
      notify(
        "Microphone transcription is unavailable in this browser. You can use your device’s keyboard dictation.",
        true,
      );
      return;
    }
    const speech = new Recognizer();
    const handle = { stop: () => speech.stop(), cancel: () => speech.abort() };
    recording.current = handle;
    speech.lang = navigator.language;
    speech.continuous = true;
    speech.onresult = ({ results, resultIndex }) => {
      if (recording.current === handle)
        for (let i = resultIndex; i < results.length; i++)
          if (results[i].isFinal) insert(results[i][0].transcript);
    };
    speech.onend = () => finish(handle);
    speech.onerror = ({ error }) =>
      finish(
        handle,
        error === "not-allowed"
          ? "Allow microphone access to dictate a message."
          : `Dictation stopped (${error}). You can use your device’s keyboard dictation.`,
      );
    try {
      speech.start();
      setState("listening");
    } catch (error) {
      finish(handle, String(error));
    }
  }

  const label =
    state === "off"
      ? "Transcribe microphone"
      : state === "starting"
        ? "Cancel dictation"
        : "Stop dictation";
  return (
    <button
      type="button"
      className="icon-button dictation-button"
      aria-label={label}
      title={state === "off" ? "Dictate into the message box" : label}
      aria-pressed={state !== "off"}
      disabled={state === "finishing"}
      onClick={toggle}
    >
      {state === "starting" || state === "finishing" ? (
        <LoaderCircle size={16} className="spin" />
      ) : state === "listening" ? (
        <Square size={14} />
      ) : (
        <Mic size={16} />
      )}
    </button>
  );
}
