// Exercise the installed WebView2 app. The caller binds its test endpoint to loopback.
import { chromium } from "playwright";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const [, , port, pid] = process.argv;
let browser;
for (let attempt = 0; attempt < 60 && !browser; attempt++) {
  try {
    browser = await chromium.connectOverCDP(
      "http://127.0.0.1:" + Number(port),
      { timeout: 1000 },
    );
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
assert(browser, "The installed WebView2 debugging endpoint did not open");
const context = browser.contexts()[0];
const main = context.pages().find((page) => !page.url().includes("mini.html"));
assert(main, "Main webview is missing");
await main.waitForFunction(() => !!window.__TAURI_INTERNALS__?.invoke);
const call = (action, payload = {}) =>
  main.evaluate(
    ([action, payload]) =>
      window.__TAURI_INTERNALS__.invoke("dispatch", { action, payload }),
    [action, payload],
  );
const original = await call("mini.get");
try {
  await call("mini.save", { ...original, visibility: "always", shortcut: "" });
  execFileSync(
    "python",
    [fileURLToPath(new URL("./test-mini-window.py", import.meta.url)), pid],
    { stdio: "inherit" },
  );
  await call("mini.hide");
  await call("mini.show");
  console.log("Installed Mini settings, tuck-away and wake controls passed.");
} finally {
  await call("mini.save", original);
  await browser.close();
}
