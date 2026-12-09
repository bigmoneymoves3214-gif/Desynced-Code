import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
export function TerminalOutput({ output }: { output: string }) {
  const ref = useRef<HTMLDivElement>(null),
    terminal = useRef<Terminal | null>(null),
    previous = useRef("");
  useEffect(() => {
    const t = new Terminal({
      disableStdin: true,
      convertEol: true,
      cursorBlink: false,
      fontSize: 12,
      fontFamily: "SFMono-Regular, Consolas, monospace",
      theme: {
        background: "#101013",
        foreground: "#b9bac1",
        cursor: "#101013",
      },
      scrollback: 2000,
    });
    const fit = new FitAddon();
    t.loadAddon(fit);
    t.open(ref.current!);
    const observer = new ResizeObserver(() => {
      try {
        fit.fit();
      } catch {
        /* Wait for visible layout. */
      }
    });
    observer.observe(ref.current!);
    terminal.current = t;
    t.write(previous.current);
    return () => {
      observer.disconnect();
      t.dispose();
      terminal.current = null;
    };
  }, []);
  useEffect(() => {
    if (output.startsWith(previous.current))
      terminal.current?.write(output.slice(previous.current.length));
    else {
      terminal.current?.reset();
      terminal.current?.write(output);
    }
    previous.current = output;
  }, [output]);
  return (
    <div
      className="terminal-output"
      ref={ref}
      aria-label="Read-only command output"
    />
  );
}
