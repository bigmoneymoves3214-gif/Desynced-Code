import assert from "node:assert/strict";
import { chromium } from "playwright-core";

// Run against the real Dispatch HTTP service and production Vite files using
// a temporary workspace. Native package startup is checked by the installer test.
const [, , url] = process.argv;
const code = process.env.DESYNCED_FIXTURE_CODE;
const browser = await chromium.launch({
  channel: process.platform === "win32" ? "msedge" : "chrome",
  headless: true,
});
try {
  const phone = await browser.newPage({
    viewport: { width: 390, height: 740 },
    hasTouch: true,
  });
  phone.setDefaultTimeout(15000);
  await phone.goto(url);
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
    "Dispatch pairing, phone context, navigation and paired reload passed.",
  );
} finally {
  await browser.close();
}
