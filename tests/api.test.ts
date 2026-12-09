import { describe, it, expect } from "vitest";
import { newProvider, api, isRunning } from "../src/lib/api";
describe("desktop boundary", () => {
  it("does not execute or simulate native tools in a browser", async () => {
    await expect(api("agent.start", {})).rejects.toThrow("desktop app");
  });
  it("does not pretend providers are configured or capabilities discovered", () => {
    const provider = newProvider("deepseek");
    expect(provider.model).toBe("");
    expect(provider.capabilities.source).toContain("User-configured");
    expect(provider.inputPrice).toBeNull();
  });
  it("recognizes approval waits as active runs", () => {
    expect(isRunning("approval")).toBe(true);
    expect(isRunning("completed")).toBe(false);
  });
});
