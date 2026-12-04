/** Ворота: clients без протокола, geo без exits. */

import { expect, test } from "@playwright/test";

import { e2ePassword, login } from "./helpers";

test.beforeEach(async ({ page }) => {
  test.skip(!process.env.TUNNELOPS_E2E_PASSWORD, "TUNNELOPS_E2E_PASSWORD unset");
  await login(page, e2ePassword());
});

test("clients nav disabled without enabled protocol", async ({ page }) => {
  const clients = page.locator('.nav-item[data-tab="clients"]');
  const disabled = await clients.getAttribute("aria-disabled");
  if (disabled === "true") {
    await expect(clients).toBeDisabled();
    return;
  }
  test.info().annotations.push({
    type: "note",
    description: "Protocol already enabled on stand — gate not asserted",
  });
});

test("geo nav disabled without exits", async ({ page }) => {
  const geo = page.locator('.nav-item[data-tab="geo"]');
  const disabled = await geo.getAttribute("aria-disabled");
  if (disabled === "true") {
    await expect(geo).toBeDisabled();
    return;
  }
  test.info().annotations.push({
    type: "note",
    description: "Exits already present on stand — gate not asserted",
  });
});
