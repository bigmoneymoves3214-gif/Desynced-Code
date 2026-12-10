import { Choice } from "./Choice";
import { useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { api, chooseDirectory } from "../lib/api";
import type { VmTarget } from "../lib/types";
import { Busy, Modal } from "./ui";

export function CreateVM({
  close,
  created,
  notify,
}: {
  close: () => void;
  created: (target: VmTarget, installationRequired: boolean) => Promise<void>;
  notify: (s: string, error?: boolean) => void;
}) {
  const [config, setConfig] = useState({
    name: "Desynced Lab",
    storageDirectory: "",
    sourceKind: "iso",
    sourcePath: "",
    memoryGib: 8,
    processors: 4,
    diskGib: 80,
    switchId: "",
    secureBoot: true,
    virtualTpm: true,
    nestedVirtualization: false,
  });
  const [switches, setSwitches] = useState<
      { id: string; name: string; type: string }[]
    >([]),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ switches: typeof switches }>("vm.inventory")
      .then((r) => setSwitches(r.switches))
      .catch((e) => notify(String(e), true));
  }, []);
  const pick = async (storage = false) => {
    try {
      const path = storage
        ? await chooseDirectory()
        : await open({
            multiple: false,
            title:
              config.sourceKind === "iso"
                ? "Choose Windows installation ISO"
                : "Choose detached Windows VHDX",
            filters: [
              {
                name: config.sourceKind.toUpperCase(),
                extensions: [config.sourceKind],
              },
            ],
          });
      if (typeof path === "string")
        setConfig((c) => ({
          ...c,
          [storage ? "storageDirectory" : "sourcePath"]: path,
        }));
    } catch (e) {
      notify(String(e), true);
    }
  };
  return (
    <Modal
      title="Create Windows VM"
      close={() => {
        if (!busy) close();
      }}
    >
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          void api<{ target: VmTarget; installationRequired: boolean }>(
            "vm.create",
            { config },
          )
            .then(async (r) => {
              await created(r.target, r.installationRequired);
              close();
            })
            .catch((e) => notify(String(e), true))
            .finally(() => setBusy(false));
        }}
      >
        <p>
          A real Generation 2 Hyper-V VM. Windows installation media and a
          license are supplied by you.
        </p>
        <label>
          Name
          <input
            required
            maxLength={80}
            value={config.name}
            onChange={(e) => setConfig({ ...config, name: e.target.value })}
          />
        </label>
        <label>
          Windows source
          <Choice
            aria-label="Windows source"
            value={config.sourceKind}
            onValueChange={(value) =>
              setConfig({
                ...config,
                sourceKind: value,
                sourcePath: "",
              })
            }
          >
            <option value="iso">Install from ISO</option>
            <option value="vhdx">Clone prepared VHDX</option>
          </Choice>
        </label>
        <label>
          {config.sourceKind === "iso" ? "Windows ISO" : "Detached VHDX image"}
          <div className="vm-path-row">
            <input required readOnly value={config.sourcePath} />
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => void pick()}
            >
              Choose…
            </button>
          </div>
        </label>
        <label>
          VM storage
          <div className="vm-path-row">
            <input required readOnly value={config.storageDirectory} />
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => void pick(true)}
            >
              Choose…
            </button>
          </div>
        </label>
        <div className="vm-resources">
          {(
            [
              ["memoryGib", "RAM (GiB)", 2, 128],
              ["processors", "Processors", 1, 64],
              ["diskGib", "Disk (GiB)", 32, 2048],
            ] as const
          ).map(([key, label, min, max]) => (
            <label key={key}>
              {label}
              <input
                type="number"
                min={min}
                max={max}
                required
                disabled={key === "diskGib" && config.sourceKind === "vhdx"}
                value={config[key]}
                onChange={(e) =>
                  setConfig({ ...config, [key]: Number(e.target.value) })
                }
              />
            </label>
          ))}
        </div>
        <label>
          Network
          <Choice
            aria-label="Network"
            value={config.switchId}
            onValueChange={(value) => setConfig({ ...config, switchId: value })}
          >
            <option value="">Disconnected</option>
            {switches.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} · {s.type}
              </option>
            ))}
          </Choice>
        </label>
        {(
          [
            ["secureBoot", "Secure Boot"],
            ["virtualTpm", "Virtual TPM"],
            [
              "nestedVirtualization",
              "Expose nested virtualization for hypervisor development",
            ],
          ] as const
        ).map(([key, label]) => (
          <label key={key} className="checkbox-row">
            <input
              type="checkbox"
              checked={config[key]}
              onChange={(e) =>
                setConfig({ ...config, [key]: e.target.checked })
              }
            />
            {label}
          </label>
        ))}
        <p className="fineprint">
          {config.sourceKind === "iso"
            ? "After creation, start the VM and open its console to install Windows. Configure its guest administrator account here afterward."
            : "The original VHDX is copied. Use a powered-off, detached image with checkpoints merged. Configure its existing Windows account after creation."}{" "}
          Nested virtualization depends on host CPU support.
        </p>
        <div className="modal-actions">
          <button className="button primary" disabled={busy}>
            {busy ? <Busy /> : null}
            {busy ? "Creating VM…" : "Create VM"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
