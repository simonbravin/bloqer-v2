import { expect, test } from "./fixtures";

test("WhatsApp administration is usable without a number and never pretends sending is enabled", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(process.env.E2E_USER_EMAIL!);
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 30_000 });
  await page.goto("/configuracion/whatsapp");
  await expect(page.getByRole("heading", { name: "WhatsApp", exact: true })).toBeVisible();
  const company = page.getByLabel("Empresa", { exact: true });
  const options = await company.locator("option").evaluateAll(rows => rows.map(row => (row as HTMLOptionElement).value).filter(Boolean));
  expect(options.length).toBeGreaterThan(0);
  // Pick explicitly even for a sole-company fixture; every subsequent form must retain this scope.
  await company.selectOption(options[0]!);
  await page.getByRole("button", { name: "Ver empresa", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`empresa=${options[0]}`));
  await expect(page.getByText("Sin número conectado", { exact: true })).toBeVisible();
  await expect(page.getByText("Envíos deshabilitados", { exact: true })).toBeVisible();
  await page.getByText("Configurar conexión administrada", { exact: true }).click();
  await expect(page.getByRole("button", { name: "Verificar y conectar", exact: true })).toBeDisabled();
  await expect(page.getByLabel("Credencial de acceso", { exact: true })).toHaveAttribute("type", "password");
  await expect(page.getByLabel("Credencial de acceso", { exact: true })).toHaveValue("");
  const recoveryResponse = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === "/configuracion/whatsapp");
  await page.getByRole("button", { name: "Revisar estados pendientes", exact: true }).click();
  const recovered = await recoveryResponse;
  expect([200, 303]).toContain(recovered.status());
  await expect(page).toHaveURL(/notice=/, { timeout: 30_000 });
  await expect(page.getByRole("status").filter({ hasText: "No se reenviaron mensajes" })).toBeVisible({ timeout: 30_000 });
  await expect(company).toHaveValue(options[0]!);
  expect(new URL(page.url()).searchParams.get("empresa")).toBe(options[0]);
  await expect(page.getByRole("navigation", { name: "Páginas de consentimientos de WhatsApp" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("Meta endpoint is public only at the exact path and rejects unverified callbacks", async ({ request }) => {
  const verify = await request.get("/api/integrations/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=invalid&hub.challenge=123");
  expect(verify.status()).toBe(403);
  const callback = await request.post("/api/integrations/whatsapp/webhook", { data: { object: "whatsapp_business_account", entry: [] } });
  expect(callback.status()).toBe(503); // CI has no Meta configuration; the channel stays off.
  expect(callback.headers()["cache-control"]).toBe("no-store");
});

test("OC WhatsApp entry and history are usable with the channel off on every viewport", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(process.env.E2E_USER_EMAIL!);
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 30_000 });
  const order = "/proyectos/a0000010-0000-4000-8000-000000000010/ordenes-compra/a0000020-0000-4000-8000-000000000020";
  await page.goto(order);
  await page.getByRole("link", { name: "WhatsApp y seguimiento", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${order}/whatsapp$`), { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: /· WhatsApp/ })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "El canal oficial está deshabilitado" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Historial de esta OC" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirmar envío por WhatsApp" })).toHaveCount(0);
  const historyResponse = page.waitForResponse(response => response.request().method() === "POST" && new URL(response.url()).pathname === `${order}/whatsapp`);
  await page.getByRole("button", { name: "Actualizar historial", exact: true }).click();
  const refreshed = await historyResponse;
  expect(refreshed.ok()).toBe(true);
  // RSC readers may cancel the HTTP stream after consuming the result. Assert
  // the completed UI state instead of waiting for transport EOF.
  await expect(page.getByTestId("order-whatsapp-panel")).toHaveAttribute("aria-busy", "false");
  await expect(page.getByText("Todavía no hay entregas por WhatsApp.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Actualizar historial", exact: true })).toBeEnabled();
  await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("link", { name: "Avisos de aprobación e historial", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${order}/whatsapp/aprobacion$`), { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: /· Aviso de aprobación/ })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "El canal oficial está deshabilitado" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Historial de avisos de aprobación" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirmar aviso por WhatsApp", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Actualizar historial", exact: true }).click();
  await expect(page.getByTestId("approval-whatsapp-panel")).toHaveAttribute("aria-busy", "false");
  await expect(page.getByText("Todavía no hay avisos de aprobación por WhatsApp.")).toBeVisible();
  await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("link", { name: "Volver a la OC" }).click();
  await expect(page).toHaveURL(new RegExp(`${order}$`), { timeout: 30_000 });
});
