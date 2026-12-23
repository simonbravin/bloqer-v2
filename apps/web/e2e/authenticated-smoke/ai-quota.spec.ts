import { expect, test } from "./fixtures";

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(process.env.E2E_USER_EMAIL!);
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 30_000 });
});

test("AI quota preserves an invoice original, waits and offers manual entry after storage failure", async ({ page }) => {
  let reads = 0;
  const uploadedBodies: string[] = [];
  await page.route("**/api/ai/supplier-invoice-preview", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { enabled: true } });
    reads++;
    uploadedBodies.push(route.request().postData() ?? "");
    return route.fulfill(reads === 1
      ? { status: 429, headers: { "Retry-After": "2" }, json: { error: "Alcanzaste temporalmente el límite de consultas de Bloqer AI.", code: "AI_QUOTA_EXCEEDED" } }
      : { status: 503, json: { error: "No se pudo verificar la disponibilidad de IA. Reintentá o continuá con la carga manual.", code: "AI_QUOTA_UNAVAILABLE" } });
  });
  await page.goto("/finanzas/facturas-proveedor");
  await page.getByRole("button", { name: "Nueva factura", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Nueva factura de gasto", exact: true });
  await dialog.getByRole("button", { name: /^Desde un comprobante/ }).click();
  const file = dialog.locator('input[type="file"]').first();
  await file.setInputFiles({ name: "cuota-original.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7 SYNTHETIC QUOTA TEST") });
  const read = dialog.getByRole("button", { name: "Leer comprobante", exact: true });
  await read.click();
  await expect(dialog.getByText(/Podés volver a intentar en 2 segundos/)).toBeVisible();
  await expect(read).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Continuar con carga manual", exact: true }).first()).toBeEnabled();
  await expect(dialog.getByText("cuota-original.pdf", { exact: true })).toBeVisible();
  await expect(read).toBeEnabled({ timeout: 5000 });
  expect(reads).toBe(1);
  await read.click();
  await expect(dialog.getByText(/No se pudo verificar la disponibilidad de IA/)).toBeVisible();
  await expect(read).toBeEnabled();
  await expect(dialog.getByText("cuota-original.pdf", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Continuar con carga manual", exact: true }).first().click();
  await expect(dialog.getByLabel("Proveedor o empleado", { exact: true })).toBeVisible();
  expect(reads).toBe(2);
  for (const body of uploadedBodies) {
    expect(body).toContain('filename="cuota-original.pdf"');
    expect(body).toContain("%PDF-1.7 SYNTHETIC QUOTA TEST");
  }
});

test("chat retains the question on quota and storage errors without automatically resending", async ({ page }) => {
  let reads = 0;
  await page.route("**/api/ai/chat", route => {
    reads++;
    return route.fulfill(reads === 1
      ? { status: 429, headers: { "Retry-After": "2" }, json: { error: "Límite de consultas de Bloqer AI." } }
      : { status: 503, json: { error: "No se pudo verificar la disponibilidad de IA. Reintentá o continuá con la carga manual." } });
  });
  await page.getByRole("button", { name: "Preguntale a Bloqer", exact: true }).click();
  const input = page.getByLabel("Pregunta para Bloqer AI", { exact: true });
  const send = page.getByTestId("bloqer-ai-send");
  await input.fill("Consulta sintética que debo poder recuperar");
  await send.click();
  await expect(input).toHaveValue("Consulta sintética que debo poder recuperar");
  await expect(send).toBeDisabled();
  await expect(send).toBeEnabled({ timeout: 5000 });
  expect(reads).toBe(1);
  await send.click();
  await expect(page.getByText(/No se pudo verificar la disponibilidad de IA/)).toBeVisible();
  await expect(input).toHaveValue("Consulta sintética que debo poder recuperar");
  await expect(send).toBeEnabled();
  expect(reads).toBe(2);
});
