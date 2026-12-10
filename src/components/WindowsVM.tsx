import { Choice } from "./Choice";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import type { Bootstrap, VmTarget } from "../lib/types";
import { Plus, Trash2, Check, KeyRound, Settings2 } from "../lib/icons";
import { Badge, Busy, Modal } from "./ui";
import { CreateVM } from "./CreateVM";
interface Machine {
  vmId: string;
  name: string;
  state: string;
  generation: number;
}
export function WindowsVM({
  data,
  refresh,
  notify,
}: {
  data: Bootstrap;
  refresh: () => Promise<void>;
  notify: (s: string, error?: boolean) => void;
}) {
  const [available, setAvailable] = useState<boolean | null>(null),
    [machines, setMachines] = useState<Machine[]>([]),
    [editing, setEditing] = useState<VmTarget | null>(null),
    [password, setPassword] = useState(""),
    [busy, setBusy] = useState("");
  const [creating, setCreating] = useState(false),
    [runs, setRuns] = useState<Record<string, unknown>[]>([]);
  const loadRuns = () =>
    api<Record<string, unknown>[]>("vm.labRuns")
      .then(setRuns)
      .catch((e) => notify(String(e), true));
  const run = async (id: string, fn: () => Promise<void>) => {
    setBusy(id);
    try {
      await fn();
    } catch (e) {
      notify(String(e), true);
    } finally {
      setBusy("");
    }
  };
  useEffect(() => {
    let active = true;
    api<{ available: boolean }>("vm.status")
      .then((s) => {
        if (active) setAvailable(s.available);
      })
      .catch((e) => {
        if (active) {
          setAvailable(false);
          notify(String(e), true);
        }
      });
    return () => {
      active = false;
    };
  }, []);
  const discover = () =>
    run("discover", async () => {
      const items = await api<Machine[]>("vm.discover");
      setMachines(items);
      notify(
        `${items.length} local Hyper-V VM${items.length === 1 ? "" : "s"} found.`,
      );
    });
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Windows VMs</h1>
          <p>
            Create Windows guests, test drivers and recover from checkpoints.
          </p>
        </div>
        <Badge>
          {available === null
            ? "Checking Hyper-V"
            : available
              ? "Hyper-V available"
              : "Hyper-V unavailable"}
        </Badge>
      </div>
      <label className="vm-enable-row">
        <div>
          <strong>Allow Agent for Windows VMs</strong>
          <p>
            Expose VM tools to new agent runs. Only enabled targets below are
            available.
          </p>
        </div>
        <input
          type="checkbox"
          role="switch"
          checked={data.windowsVmEnabled}
          disabled={!!busy || available !== true}
          onChange={(e) => {
            const enabled = e.target.checked;
            void run("enable", async () => {
              await api("vm.enable", { enabled });
              await refresh();
            });
          }}
        />
      </label>
      {available === false && (
        <p className="fineprint vm-requirements">
          Requires a Windows Hyper-V host and a Windows 10/11 or Server 2016+
          guest. Run Desynced with an account that can manage Hyper-V. Windows
          Home does not include the Hyper-V role.{" "}
          <a
            href="https://learn.microsoft.com/en-us/windows-server/virtualization/hyper-v/powershell-direct"
            target="_blank"
            rel="noreferrer"
          >
            Requirements
          </a>
        </p>
      )}
      <div className="section-title vm-target-heading">
        <h3>Allowed guests</h3>
        <span className="spacer" />
        <button
          className="button primary"
          disabled={!data.windowsVmEnabled || !!busy}
          onClick={() => setCreating(true)}
        >
          <Plus size={14} />
          Create VM
        </button>
        <button
          className="button"
          disabled={!data.windowsVmEnabled || !!busy}
          onClick={() => void discover()}
        >
          {busy === "discover" ? <Busy /> : null}Refresh VMs
        </button>
        <button
          className="button primary"
          disabled={!data.windowsVmEnabled || !!busy}
          onClick={() => {
            setEditing({
              id: crypto.randomUUID(),
              name: "",
              vmId: "",
              username: "",
              enabled: true,
            });
            setPassword("");
            if (!machines.length) void discover();
          }}
        >
          <Plus size={14} />
          Add guest
        </button>
      </div>
      <div className="vm-target-list">
        {data.vmTargets.map((t) => (
          <article key={t.id} className="vm-target-card">
            <div>
              <h3>
                {t.name}
                <Badge>{t.enabled ? "Enabled" : "Disabled"}</Badge>
              </h3>
              <p className="mono">{t.vmId}</p>
              <span>{t.username || "Guest credentials not configured"}</span>
            </div>
            <button
              className="button"
              disabled={!!busy || !data.windowsVmEnabled || !t.enabled}
              onClick={() =>
                void run(t.id, async () => {
                  await api("vm.control", { id: t.id, operation: "start" });
                  notify("VM start requested.");
                })
              }
            >
              Start
            </button>
            <button
              className="button"
              disabled={!data.windowsVmEnabled || !t.enabled}
              onClick={() =>
                void run(t.id, async () => {
                  await api("vm.console", { id: t.id });
                })
              }
            >
              Console
            </button>
            <button
              className="button"
              disabled={!!busy || !data.windowsVmEnabled || !t.enabled}
              onClick={() =>
                void run(t.id, async () => {
                  const r = await api<{ output: string }>("vm.test", {
                    id: t.id,
                  });
                  notify(`Guest connected: ${r.output.trim()}`);
                })
              }
            >
              {busy === t.id ? <Busy /> : <KeyRound size={14} />}Test
            </button>
            <button
              className="icon-button"
              aria-label={`Edit ${t.name}`}
              onClick={() => {
                setEditing({ ...t });
                setPassword("");
              }}
            >
              <Settings2 size={16} />
            </button>
            <button
              className="icon-button danger"
              aria-label={`Remove ${t.name}`}
              onClick={() =>
                void run(t.id, async () => {
                  await api("vm.delete", { id: t.id });
                  await refresh();
                })
              }
            >
              <Trash2 size={16} />
            </button>
          </article>
        ))}
        {!data.vmTargets.length && (
          <p className="vm-no-targets">No guests configured.</p>
        )}
      </div>
      <div className="setting-row">
        <div>
          <strong>Available to the agent</strong>
          <p>
            List, start, shut down and checkpoint VMs. Run PowerShell, inspect
            files, edit code, install dependencies and run builds/tests inside
            an enabled guest. Guest permissions come from its configured
            account.
          </p>
        </div>
      </div>
      <p className="fineprint vm-requirements">
        Guest passwords stay in Windows Credential Manager. Normal permission
        modes ask before VM operations; Bypass Permissions runs them without
        prompts. Cancelling a host request may not stop a command already
        running inside the guest. Interactive desktop/screen control is not
        included.
      </p>
      {editing && (
        <Modal title="Configure Windows guest" close={() => setEditing(null)}>
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              void run("save", async () => {
                await api("vm.save", { target: editing, password });
                setPassword("");
                setEditing(null);
                await refresh();
                notify("Guest configuration saved.");
              });
            }}
          >
            <label>
              Hyper-V machine
              <Choice
                aria-label="Hyper-V machine"
                required
                value={editing.vmId}
                onValueChange={(value) => {
                  const m = machines.find((x) => x.vmId === value);
                  setEditing({
                    ...editing,
                    vmId: value,
                    name: m?.name || editing.name,
                  });
                }}
              >
                <option value="" disabled>
                  Select a local VM
                </option>
                {!machines.some((m) => m.vmId === editing.vmId) &&
                  editing.vmId && (
                    <option value={editing.vmId}>{editing.name}</option>
                  )}
                {machines.map((m) => (
                  <option key={m.vmId} value={m.vmId}>
                    {m.name} · {m.state}
                  </option>
                ))}
              </Choice>
            </label>
            <label>
              Display name
              <input
                required
                value={editing.name}
                onChange={(e) =>
                  setEditing({ ...editing, name: e.target.value })
                }
              />
            </label>
            <label>
              Guest account
              <input
                required
                autoComplete="off"
                placeholder="VMNAME\user or DOMAIN\user"
                value={editing.username}
                onChange={(e) =>
                  setEditing({ ...editing, username: e.target.value })
                }
              />
            </label>
            <label>
              Guest password
              <input
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Leave blank to keep the stored password"
              />
            </label>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={editing.enabled}
                onChange={(e) =>
                  setEditing({ ...editing, enabled: e.target.checked })
                }
              />
              Allow this guest
            </label>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={!!editing.driverLab}
                onChange={(e) =>
                  setEditing({ ...editing, driverLab: e.target.checked })
                }
              />
              Allow driver lab experiments in this guest
            </label>
            <div className="modal-actions">
              <button
                className="button primary"
                disabled={!!busy || !editing.vmId}
              >
                {busy === "save" ? <Busy /> : <Check size={14} />}Save guest
              </button>
            </div>
          </form>
        </Modal>
      )}
      {creating && (
        <CreateVM
          close={() => setCreating(false)}
          notify={notify}
          created={async (t, installationRequired) => {
            await refresh();
            setEditing(t);
            setPassword("");
            notify(
              installationRequired
                ? "VM created. Start it and open Console to install Windows, then configure its account."
                : "VM cloned. Start it, then configure its guest account.",
            );
          }}
        />
      )}
      <div className="section-title">
        <h3>Driver experiments</h3>
        <span className="spacer" />
        <button className="button" onClick={() => void loadRuns()}>
          Refresh results
        </button>
      </div>
      <p className="fineprint">
        Choose a VM execution target in a new chat, then ask the agent to
        prepare a checkpoint, upload the driver, run a test and collect crash
        evidence. Restore the checkpoint after collecting artifacts. Guest
        crashes are normally contained; this is not a guarantee against
        hypervisor or hardware faults.
      </p>
      {runs.map((r) => (
        <article className="vm-target-card" key={String(r.id)}>
          <div>
            <h3>{String(r.status).replaceAll("_", " ")}</h3>
            <p className="mono">{String(r.id)}</p>
            <span>Checkpoint: {String(r.checkpoint)}</span>
            {Array.isArray(r.collections) &&
              r.collections.map((c: { directory: string }) => (
                <p key={c.directory} className="mono">
                  {c.directory}
                </p>
              ))}
          </div>
          <button
            className="button"
            disabled={!!busy || !data.windowsVmEnabled}
            onClick={() =>
              void run(String(r.id), async () => {
                await api("vm.control", {
                  id: r.targetId,
                  operation: "restore",
                  name: r.checkpoint,
                });
                notify(
                  "Checkpoint restored. Newer guest changes were discarded.",
                );
              })
            }
          >
            Restore checkpoint
          </button>
        </article>
      ))}
    </>
  );
}
