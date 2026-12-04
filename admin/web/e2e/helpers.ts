/** Общие хелперы Playwright. */

import { expect, type Page } from "@playwright/test";

export function e2ePassword(): string {
  const pwd = process.env.TUNNELOPS_E2E_PASSWORD;
  if (!pwd) {
    throw new Error("Set TUNNELOPS_E2E_PASSWORD (admin login for E2E)");
  }
  return pwd;
}

export async function login(page: Page, password = e2ePassword()): Promise<void> {
  await page.goto("/login");
  await page.locator('input[name="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await expect(page.locator("#root")).toBeVisible({ timeout: 30_000 });
}

export async function openTab(page: Page, tab: string): Promise<void> {
  await page.locator(`.nav-item[data-tab="${tab}"]`).click();
  await expect(page.locator(`#panel-${tab}`)).toBeVisible();
}
