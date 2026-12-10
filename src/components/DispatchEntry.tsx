import { useEffect, useState } from "react";
import App from "../App";
import { phoneRequest } from "../lib/dispatch";
import { Busy, Mark } from "./ui";

export function DispatchEntry() {
  const [stage, setStage] = useState<"loading" | "pair" | "connected">(
    "loading",
  );
  const [code, setCode] = useState(""),
    [name, setName] = useState("My phone"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const unpair = () => {
      setStage("pair");
      setCode("");
    };
    window.addEventListener("dispatch-unpaired", unpair);
    phoneRequest("state", undefined, controller.signal)
      .then(() => setStage("connected"))
      .catch((e) => {
        if (!controller.signal.aborted) {
          setStage("pair");
          setError(String(e.message));
        }
      });
    return () => {
      controller.abort();
      window.removeEventListener("dispatch-unpaired", unpair);
    };
  }, []);
  if (stage === "connected") return <App />;
  return (
    <main className="pair-screen">
      <form
        className="pair-card form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          setError("");
          try {
            await phoneRequest("pair", { code, name });
            setCode("");
            setStage("connected");
          } catch (e) {
            setError(String(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Mark />
        <h1>Connect to Desynced</h1>
        {stage === "loading" ? (
          <Busy>Connecting…</Busy>
        ) : (
          <>
            <p>Enter the code from Settings → Dispatch on your computer.</p>
            <label>
              Pairing code
              <input
                autoComplete="one-time-code"
                inputMode="numeric"
                pattern="[0-9]{6}"
                maxLength={6}
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
            <label>
              Device name
              <input
                required
                maxLength={50}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            {error && !error.includes("Pair this device") && (
              <p role="alert">{error}</p>
            )}
            <button className="button primary" disabled={busy}>
              {busy ? "Connecting…" : "Connect"}
            </button>
          </>
        )}
      </form>
    </main>
  );
}
