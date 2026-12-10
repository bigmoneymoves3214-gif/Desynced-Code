import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { DispatchSettings } from "../src/components/DispatchSettings";
import { api } from "../src/lib/api";
vi.mock("../src/lib/api", async () => ({
  ...(await vi.importActual<typeof import("../src/lib/api")>("../src/lib/api")),
  native: true,
  api: vi.fn(),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("enables Dispatch through native IPC and generates a pairing code", async () => {
  vi.mocked(api).mockImplementation(async (action) => {
    if (action === "dispatch.status")
      return { enabled: false, port: 43821, devices: [] } as never;
    return {
      enabled: true,
      port: 43821,
      addresses: ["http://192.168.1.5:43821"],
      devices: [],
      pairing:
        action === "dispatch.pair"
          ? { code: "123456", expiresAt: Math.floor(Date.now() / 1000) + 120 }
          : null,
    } as never;
  });
  render(<DispatchSettings notify={() => {}} />);
  await waitFor(() => expect(api).toHaveBeenCalledWith("dispatch.status"));
  fireEvent.click(screen.getByRole("button", { name: "Enable Dispatch" }));
  await screen.findByText("http://192.168.1.5:43821");
  expect(api).toHaveBeenCalledWith("dispatch.enable", {
    enabled: true,
    port: 43821,
  });
  fireEvent.click(screen.getByRole("button", { name: "Generate code" }));
  expect(await screen.findByLabelText("Pairing code")).toHaveTextContent(
    "123456",
  );
  fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
  await waitFor(() =>
    expect(api).toHaveBeenCalledWith("dispatch.enable", {
      enabled: false,
      port: 43821,
    }),
  );
});
