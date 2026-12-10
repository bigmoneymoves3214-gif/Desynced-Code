import * as Select from "@radix-ui/react-select";
import catalog from "../lib/reasoning-models.json";
import { Check, ChevronDown, SlidersHorizontal } from "../lib/icons";
import type { ProviderConfig } from "../lib/types";

export function effortLevels(
  provider: ProviderConfig,
  model: string,
): string[] {
  if (provider.kind === "custom" || provider.kind === "openrouter")
    return provider.capabilities.reasoning ? ["low", "medium", "high"] : [];
  const base = model.replace(/-(?:\d{4}-\d{2}-\d{2}|\d{8})$/, "");
  return (
    catalog.find(
      (group) =>
        group.provider === provider.kind &&
        !(group.textOnly && provider.capabilities.tools) &&
        group.models.includes(base),
    )?.levels || []
  );
}

const names: Record<string, string> = {
  default: "Model default",
  off: "Off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

export function EffortPicker({
  provider,
  model,
  value,
  disabled,
  change,
}: {
  provider: ProviderConfig;
  model: string;
  value?: string | null;
  disabled: boolean;
  change: (level: string) => void;
}) {
  const levels = effortLevels(provider, model);
  if (!levels.length) return null;
  const selected = value && levels.includes(value) ? value : "default";
  const deepseek = provider.kind === "deepseek";
  const defaultLabel = deepseek ? "Model default (High)" : names.default;
  const label = selected === "default" ? defaultLabel : names[selected];
  return (
    <Select.Root value={selected} disabled={disabled} onValueChange={change}>
      <Select.Trigger
        className="choice-trigger effort-trigger"
        aria-label={`Reasoning effort, ${label}`}
        title={`Reasoning effort · ${label}`}
      >
        <SlidersHorizontal size={14} aria-hidden="true" />
        <span>
          {selected === "default" ? (deepseek ? "High" : "Auto") : label}
        </span>
        <ChevronDown size={11} aria-hidden="true" />
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          side="top"
          align="start"
          sideOffset={7}
          collisionPadding={10}
          className="choice-menu effort-menu"
        >
          <Select.Viewport>
            <Select.Group>
              <Select.Label>Reasoning effort</Select.Label>
              <p>
                Higher effort gives the model more room to think. It can take
                longer and use more tokens.
              </p>
              {["default", ...levels].map((level) => (
                <Select.Item
                  className="choice-option"
                  value={level}
                  key={level}
                >
                  <Select.ItemText>
                    {level === "default" ? defaultLabel : names[level]}
                  </Select.ItemText>
                  <Select.ItemIndicator>
                    <Check size={14} />
                  </Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.Group>
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
