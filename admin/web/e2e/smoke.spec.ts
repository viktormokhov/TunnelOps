/** Smoke вкладок и backup. */

import { expect, test } from "@playwright/test";

import { e2ePassword, login, openTab } from "./helpers";

test.beforeEach(async ({ page }) => {
  test.skip(!process.env.TUNNELOPS_E2E_PASSWORD, "TUNNELOPS_E2E_PASSWORD unset");
  await login(page, e2ePassword());
});

test("overview / logs / traffic / settings / health visible", async ({ page }) => {
  for (const tab of ["overview", "routing", "traffic", "settings", "health"] as const) {
    await openTab(page, tab);
    await expect(page.locator(`#panel-${tab}`)).toBeVisible();
  }
});

test("backup download is not empty", async ({ page }) => {
  await openTab(page, "settings");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator("button.backup-download").click(),
  ]);
  const path = await download.path();
  expect(path).toBeTruthy();
  const fs = await import("node:fs");
  const size = fs.statSync(path!).size;
  expect(size).toBeGreaterThan(100);
});
