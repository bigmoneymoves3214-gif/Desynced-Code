import React from "react";
import { afterEach, describe, it, expect, vi } from "vitest";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { Settings } from "../src/components/Settings";
import { emptyState, api } from "../src/lib/api";
vi.mock("../src/lib/api", async () => {
  const actual =
    await vi.importActual<typeof import("../src/lib/api")>("../src/lib/api");
  return { ...actual, api: vi.fn().mockResolvedValue({ available: false }) };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
describe("permission and platform settings", () => {
  it("saves Bypass Permissions through the native policy action", async () => {
    render(
      <Settings
        data={{ ...emptyState }}
        refresh={async () => {}}
        notify={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /^Permissions$/ }));
    fireEvent.click(screen.getByRole("button", { name: /Bypass Permissions/ }));
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith("settings.permission", {
        mode: "bypass",
      }),
    );
  });
  it("shows VM settings only for a Windows host", () => {
    const props = { refresh: async () => {}, notify: () => {} };
    const view = render(
      <Settings {...props} data={{ ...emptyState, hostPlatform: "macos" }} />,
    );
    expect(
      screen.queryByRole("button", { name: /^Windows VMs$/ }),
    ).not.toBeInTheDocument();
    view.rerender(
      <Settings {...props} data={{ ...emptyState, hostPlatform: "windows" }} />,
    );
    expect(
      screen.getByRole("button", { name: /^Windows VMs$/ }),
    ).toBeInTheDocument();
  });
  it("uses bundled provider logos instead of letter placeholders", () => {
    render(
      <Settings
        data={{ ...emptyState }}
        refresh={async () => {}}
        notify={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Add provider" }));
    expect(
      screen
        .getByRole("dialog")
        .querySelector('img[src="/brands/deepseek-color.svg"]'),
    ).toBeTruthy();
    expect(
      screen.getByRole("dialog").querySelector('img[src="/brands/openai.svg"]'),
    ).toBeTruthy();
  });
});
