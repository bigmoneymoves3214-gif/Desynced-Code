import { it, expect, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { EffortPicker, effortLevels } from "../src/components/EffortPicker";
import { newProvider } from "../src/lib/api";

it("shows the actual DeepSeek default and offers its distinct levels", () => {
  const provider = newProvider("deepseek");
  expect(effortLevels(provider, "deepseek-flash")).toEqual([
    "off",
    "low",
    "high",
    "max",
  ]);
  const view = render(
    <EffortPicker
      provider={provider}
      model="deepseek-flash"
      disabled={false}
      change={vi.fn()}
    />,
  );
  expect(
    screen.getByRole("combobox", {
      name: "Reasoning effort, Model default (High)",
    }),
  ).toBeEnabled();
  view.rerender(
    <EffortPicker
      provider={provider}
      model="deepseek-flash"
      value="off"
      disabled
      change={vi.fn()}
    />,
  );
  expect(
    screen.getByRole("combobox", { name: "Reasoning effort, Off" }),
  ).toBeDisabled();
  view.rerender(
    <EffortPicker
      provider={provider}
      model="unrecognized"
      disabled={false}
      change={vi.fn()}
    />,
  );
  expect(screen.queryByRole("combobox")).toBeNull();
  cleanup();
});
it("ignores unsupported snapshots and requires opt-in for compatible endpoints", () => {
  const openai = newProvider("openai");
  expect(effortLevels(openai, "gpt-5.4-2026-03-05")).toContain("xhigh");
  expect(effortLevels(openai, "gpt-5.4-chat-latest")).toEqual([]);
  expect(effortLevels(openai, "gpt-6.2-astra")).toEqual([]);
  const custom = newProvider("custom");
  expect(effortLevels(custom, "custom-model")).toEqual([]);
  custom.capabilities.reasoning = true;
  expect(effortLevels(custom, "custom-model")).toEqual([
    "low",
    "medium",
    "high",
  ]);
});
