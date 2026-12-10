import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { chromium } from "playwright-core";

// The Windows package smoke test starts an isolated WebView2 profile with a
// loopback debugging endpoint. All app actions below go through visible UI.
const [, , debugPort, dispatchPort] = process.argv;
const debugUrl = `http://127.0.0.1:${debugPort}`;
const deadline = Date.now() + 30_000;
while (true) {
  if (
    await fetch(debugUrl + "/json/version")
      .then((r) => r.ok)
      .catch(() => false)
  )
    break;
  if (Date.now() > deadline)
    throw new Error("Installed WebView2 did not become available");
  await pause(250);
}
const host = await chromium.connectOverCDP(debugUrl);
const context = host.contexts()[0];
const app = context.pages()[0] || (await context.waitForEvent("page"));
app.setDefaultTimeout(15000);
await app.getByRole("button", { name: "Open context details" }).click();
await app.getByRole("complementary", { name: "Session context" }).waitFor();
await app.getByRole("button", { name: "Close context" }).click();
await app.getByRole("combobox", { name: "Model provider" }).press("ArrowDown");
await app.getByRole("option", { name: "Configure providers…" }).click();
await app.getByRole("button", { name: "Add provider" }).click();
await app
  .getByRole("dialog", { name: "Add a model provider" })
  .getByRole("button")
  .last()
  .scrollIntoViewIfNeeded();
await app.keyboard.press("Escape");
await app.getByRole("button", { name: "Dispatch", exact: true }).click();
await app.getByRole("spinbutton").fill(dispatchPort);
await app.getByRole("button", { name: "Enable Dispatch" }).click();
await app.getByRole("button", { name: "Generate code" }).click();
const code = await app.getByLabel("Pairing code").textContent();
const browser = await chromium.launch({ channel: "msedge", headless: true });
try {
  const phone = await browser.newPage({
    viewport: { width: 390, height: 740 },
    hasTouch: true,
  });
  phone.setDefaultTimeout(15000);
  await phone.goto(`http://127.0.0.1:${dispatchPort}`);
  await phone.getByLabel("Pairing code").fill(code.trim());
  await phone.getByRole("button", { name: "Connect", exact: true }).click();
  await phone.getByLabel("Message your coding agent").waitFor();
  await phone.getByRole("button", { name: "Open context details" }).click();
  const bounds = await phone
    .getByRole("complementary", { name: "Session context" })
    .boundingBox();
  assert(
    bounds &&
      bounds.x >= 0 &&
      bounds.x + bounds.width <= 391 &&
      bounds.height > 200,
  );
  await phone.getByRole("button", { name: "Close context" }).click();
  await phone.getByRole("button", { name: "Open navigation" }).click();
  await phone.getByRole("button", { name: "Chats", exact: true }).click();
  await phone.getByRole("heading", { name: "Desynced chats" }).waitFor();
  await phone.reload();
  await phone.getByLabel("Message your coding agent").waitFor();
  assert(
    await phone.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  console.log(
    "Installed desktop menus, context, Dispatch pairing, phone navigation and paired reload passed.",
  );
} finally {
  await browser.close();
  await app.getByRole("button", { name: "Turn off" }).click();
  await host.close();
}
