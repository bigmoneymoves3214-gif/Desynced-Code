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
  const errors = [];
  phone.on("pageerror", (error) => errors.push(String(error)));
  const failedAssets = [];
  phone.on("response", (response) => {
    if (/\/(assets|brands)\//.test(response.url()) && !response.ok())
      failedAssets.push(
        `${response.status()} ${new URL(response.url()).pathname}`,
      );
  });
  await phone.goto(url);
  await phone.getByLabel("Pairing code").fill(code.trim());
  await phone.getByRole("button", { name: "Connect", exact: true }).click();
  await phone.getByLabel("Message your coding agent").waitFor();
  await phone.getByRole("button", { name: "Open navigation" }).click();
  await phone
    .getByRole("button", { name: "Browser workflow fixture", exact: true })
    .click();
  await phone.getByText("Fixture review finished.", { exact: true }).waitFor();
  await phone.locator(".run-activity > summary").click();
  const icon = phone.locator(".uc-brand-icon").first();
  await icon.waitFor({ state: "attached" });
  await phone.waitForFunction(() =>
    [...document.querySelectorAll(".uc-brand-icon")].every(
      (img) => img.complete && img.naturalWidth > 0,
    ),
  );
  await phone.getByRole("button", { name: "Review notes.txt" }).click();
  await phone
    .locator(".inline-edit-detail")
    .getByText("Verified fixture change", { exact: false })
    .waitFor();
  assert(
    await phone.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await phone
    .locator(".message.user")
    .getByRole("button", { name: "Revert to this message" })
    .click();
  await phone
    .getByRole("checkbox", { name: "Also undo tracked workspace changes" })
    .check();
  await phone.getByRole("button", { name: "Review file revert" }).click();
  const dialog = phone.getByRole("dialog", {
    name: "Revert chat and file changes?",
  });
  const confirm = dialog.getByRole("button", { name: "Revert chat and files" });
  const box = await confirm.boundingBox();
  assert(box && box.y >= 0 && box.y + box.height <= 741);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await phone.locator(".agent-turn .history-branch").last().click();
  await phone.waitForFunction(() =>
    document
      .querySelector(".breadcrumbs strong")
      ?.textContent?.startsWith("Branch ·"),
  );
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
  assert.deepEqual(errors, []);
  assert.deepEqual(failedAssets, []);
  console.log(
    "Dispatch pairing, transcript, MCP icon, inline diff, restore confirmation, branching, phone context, navigation and paired reload passed.",
  );
} finally {
  await browser.close();
}
