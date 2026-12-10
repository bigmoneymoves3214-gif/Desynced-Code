import { copyText } from "../lib/clipboard";
import { useEffect, useState } from "react";
import { api, native } from "../lib/api";
import { Network, ShieldCheck, Trash2, Copy } from "../lib/icons";
import { Badge, Busy } from "./ui";
type DispatchStatus = {
  enabled: boolean;
  port: number;
  addresses?: string[];
  pairing?: { code: string; expiresAt: number } | null;
  devices: { id: string; name: string; pairedAt: number; lastSeen: number }[];
};
export function DispatchSettings({
  notify,
}: {
  notify: (message: string, error?: boolean) => void;
}) {
  const [status, setStatus] = useState<DispatchStatus>({
    enabled: false,
    port: 43821,
    devices: [],
  });
  const [port, setPort] = useState(43821),
    [busy, setBusy] = useState(false),
    [clock, setClock] = useState(Date.now());
  useEffect(() => {
    if (!native) return;
    let live = true;
    const refresh = () =>
      api<DispatchStatus>("dispatch.status")
        .then((s) => {
          if (live) {
            setStatus(s);
            if (s.enabled) setPort(s.port);
          }
        })
        .catch((e) => {
          if (live) notify(String(e), true);
        });
    void refresh();
    const timer = setInterval(() => {
      setClock(Date.now());
      void refresh();
    }, 5000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [notify]);
  const run = async (action: string, payload: Record<string, unknown> = {}) => {
    setBusy(true);
    try {
      setStatus(await api<DispatchStatus>(action, payload));
      setClock(Date.now());
    } catch (e) {
      notify(String(e), true);
    } finally {
      setBusy(false);
    }
  };
  const seconds = status.pairing
    ? Math.max(0, status.pairing.expiresAt - Math.floor(clock / 1000))
    : 0;
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Dispatch</h1>
          <p>Your desktop agent, from your phone.</p>
        </div>
        <Badge tone={status.enabled ? "green" : undefined}>
          {status.enabled ? "Running" : "Off"}
        </Badge>
      </div>
      <div className="setting-row">
        <div>
          <strong>Enable Dispatch</strong>
          <p>
            Host a private phone interface on this computer. Pair a device to
            send tasks, see replies and diffs, approve tools, or stop an agent.
          </p>
        </div>
        <button
          className={`button ${status.enabled ? "subtle" : "primary"}`}
          disabled={busy || !native}
          onClick={() =>
            void run("dispatch.enable", { enabled: !status.enabled, port })
          }
        >
          {busy ? <Busy /> : <Network size={15} />}
          {status.enabled ? "Turn off" : "Enable Dispatch"}
        </button>
      </div>
      {!status.enabled && (
        <label className="dispatch-port">
          Port
          <input
            type="number"
            min="1024"
            max="65535"
            value={port}
            onChange={(e) => setPort(Number(e.target.value))}
          />
          <small className="muted">
            Dispatch starts off each time you open Desynced.
          </small>
        </label>
      )}
      {status.enabled && (
        <>
          <div className="dispatch-addresses">
            <strong>Open on your phone</strong>
            {status.addresses
              ?.filter((a) => !a.includes("127.0.0.1"))
              .map((address) => (
                <div className="setting-row" key={address}>
                  <code>{address}</code>
                  <button
                    className="button subtle"
                    aria-label="Copy Dispatch address"
                    onClick={() =>
                      void copyText(address).then(
                        () => notify("Dispatch address copied."),
                        (e) => notify(String(e), true),
                      )
                    }
                  >
                    <Copy size={14} />
                    Copy
                  </button>
                </div>
              ))}
            <p className="muted">
              Use the same Wi-Fi, or replace the address with this computer’s
              private VPN IPv4 address. The local address is{" "}
              {`http://127.0.0.1:${status.port}`}.
            </p>
          </div>
          <div className="setting-row">
            <div>
              <strong>Pair a device</strong>
              <p>Open the address on your phone, then enter a fresh code.</p>
            </div>
            <button
              className="button primary"
              disabled={busy}
              onClick={() => void run("dispatch.pair")}
            >
              Generate code
            </button>
          </div>
          {status.pairing && seconds > 0 && (
            <div className="dispatch-pairing">
              <code aria-label="Pairing code">{status.pairing.code}</code>
              <span>Single use · expires in {seconds}s</span>
            </div>
          )}
          <h3>Paired devices</h3>
          {!status.devices.length && (
            <p className="muted">No devices paired.</p>
          )}
          {status.devices.map((device) => (
            <div className="setting-row" key={device.id}>
              <div>
                <strong>{device.name}</strong>
                <p>
                  Last connected{" "}
                  {new Date(device.lastSeen * 1000).toLocaleString()}
                </p>
              </div>
              <button
                className="button subtle"
                disabled={busy}
                aria-label={`Revoke ${device.name}`}
                onClick={() => void run("dispatch.revoke", { id: device.id })}
              >
                <Trash2 size={14} />
                Revoke
              </button>
            </div>
          ))}
        </>
      )}
      <div className="notice">
        <ShieldCheck size={18} />
        <div>
          <strong>Paired devices can control your agent.</strong>
          <span>
            They use your saved projects and providers and the desktop
            permission mode, including Bypass Permissions when selected. Turning
            Dispatch off revokes every device; existing agent tasks continue on
            your computer.
          </span>
        </div>
      </div>
      <p className="muted">
        Keep Desynced open and the computer awake. For access away from home,
        use a private VPN on both devices. Dispatch uses HTTP over your local
        network or VPN; it does not create a public tunnel or open router ports.
        If Windows Firewall asks, allow access only on your trusted private
        network.
      </p>
    </>
  );
}
