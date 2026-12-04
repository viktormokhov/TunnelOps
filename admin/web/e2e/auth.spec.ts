/** Auth: неверный пароль, logout. */

import { expect, test } from "@playwright/test";

import { e2ePassword, login } from "./helpers";

test("bad password stays on /login", async ({ page }) => {
  await page.goto("/login");
  await page.locator('input[name="password"]').fill("__wrong_password__");
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/login/);
  await expect(page.locator(".login-error")).toBeVisible();
});

test("logout clears session", async ({ page }) => {
  test.skip(!process.env.TUNNELOPS_E2E_PASSWORD, "TUNNELOPS_E2E_PASSWORD unset");
  await login(page, e2ePassword());
  await page.locator("#account-menu-btn").click();
  await page.locator('a[href="/logout"]').click();
  await expect(page).toHaveURL(/\/login/);
  const res = await page.request.get("/api/boot");
  expect(res.status()).toBe(401);
});
