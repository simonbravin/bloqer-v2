import { test, expect } from "@playwright/test";

const email = process.env.E2E_USER_EMAIL?.trim();
const password = process.env.E2E_USER_PASSWORD?.trim();
const configured = Boolean(process.env.E2E_BASE_URL?.trim() && email && password);

test.describe("Phase 5 finance smoke", () => {
  test.skip(!configured, "Requires E2E_BASE_URL + E2E_USER_EMAIL + E2E_USER_PASSWORD");

  test("login → tesorería loads", async ({ page }) => {
    await page.goto("/login");
    await expect(page).toHaveURL("/login");
    await page.getByLabel("Email", { exact: true }).fill(email!);
    await page.getByLabel("Contraseña", { exact: true }).fill(password!);
    await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
    await expect(page).toHaveURL("/dashboard", { timeout: 30_000 });

    await page.goto("/tesoreria");
    await expect(page.getByRole("heading", { level: 1, name: "Tesorería", exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page).toHaveURL("/tesoreria");
  });

  test("unauthenticated dashboard redirects to login", async ({ page }) => {
    await page.context().clearCookies();
    await page.goto("/dashboard");
    await expect(page).toHaveURL(url => url.pathname === "/login");
    await expect(page.getByLabel("Email", { exact: true })).toBeVisible();
  });
});
