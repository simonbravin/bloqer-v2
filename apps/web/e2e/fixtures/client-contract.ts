import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";

const active = { timeout: 75_000 };

export async function pdf(page: Page, info: TestInfo, name: string, title: string, conditions: string[]) {
  await page.setContent(`<html lang="es"><meta charset="utf-8"><body style="padding:40px;font:16px Arial;line-height:1.7">
    <h1>${title}</h1><p>Obra Demo Norte · Bloqer Demo Construcciones y Cliente Demo SA.</p>
    ${conditions.map(line => `<p>${line}</p>`).join("")}
    <p>Constancia de firma simulada por ambas partes para el piloto de Bloqer.</p></body></html>`);
  const path = info.outputPath(name);
  const bytes = await page.pdf({ path, format: "A4" });
  await info.attach(name, { path, contentType: "application/pdf" });
  return bytes;
}

export async function upload(page: Page, section: Locator, name: string, bytes: Buffer) {
  await section.getByRole("button", { name: "Adjuntar PDF", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Adjuntar PDF original", exact: true });
  await dialog.locator('input[type="file"][accept*="application/pdf"]').setInputFiles({ name, mimeType: "application/pdf", buffer: bytes });
  await dialog.getByRole("button", { name: "Subir adjunto", exact: true }).click();
  await expect(dialog).toHaveCount(0, active);
}

export async function verifyOriginal(page: Page, label: string, original: Buffer) {
  const link = page.getByRole("link", { name: label, exact: true });
  const href = await link.getAttribute("href");
  expect(href).toMatch(/^\/api\/documents\/[0-9a-f-]{36}\/download\?disposition=inline$/);
  const result = await page.request.get(href!, { maxRedirects: 0 });
  expect(result.status()).toBe(302);
  const served = await page.evaluate(async url => {
    const response = await fetch(url);
    if (!response.ok) throw new Error("El original no está disponible");
    return Array.from(new Uint8Array(await response.arrayBuffer()));
  }, result.headers().location!);
  expect(Buffer.from(served)).toEqual(original);
  return href!;
}

export async function confirm(page: Page, section: Locator, action: string, label: string, expectedOriginal?: string) {
  await section.getByRole("button", { name: action, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: action, exact: true });
  if (expectedOriginal) {
    const selected = dialog.getByRole("combobox", { name: "PDF firmado", exact: true });
    await expect(selected.locator("option:checked")).toHaveText(expectedOriginal);
    await expect(dialog.getByRole("link", { name: "Revisar PDF seleccionado", exact: true })).toBeVisible();
  }
  await dialog.getByRole("button", { name: label, exact: true }).click();
  await expect(dialog).toHaveCount(0, active);
}

/** Creates the client contract with an original through the same UI as the production portal. */
export async function createActiveDemoContract(page: Page, owner: Page, list: string, originalName: string, original: Buffer,
  schedule: { start: string; end: string }) {
  await page.goto(list);
  await page.getByRole("link", { name: "Nuevo contrato", exact: true }).click();
  await expect(page).toHaveURL(url => url.pathname === list + "/nuevo", active);
  const draft = page.getByRole("group", { name: "Datos del contrato original", exact: true });
  await expect(draft.getByText("Cliente Demo SA", { exact: true })).toBeVisible();
  await page.getByLabel("Moneda", { exact: true }).selectOption("ARS");
  await page.getByLabel("Monto original", { exact: true }).fill("12000000,00");
  await page.getByLabel("Fecha de inicio", { exact: true }).fill(schedule.start);
  await page.getByLabel("Fecha de fin original", { exact: true }).fill(schedule.end);
  await page.getByRole("button", { name: "Guardar borrador", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(list + "/[0-9a-f-]{36}$"), active);
  const detailUrl = page.url();
  const contractId = new URL(detailUrl).pathname.split("/").pop()!;
  const originalPanel = page.getByRole("region", { name: "Contrato original", exact: true });
  await expect(originalPanel.getByRole("button", { name: "Activar contrato" })).toHaveCount(0);
  await upload(page, originalPanel, originalName, original);
  await owner.goto(detailUrl);
  await confirm(owner, owner.getByRole("region", { name: "Contrato original", exact: true }), "Activar contrato", "Confirmar activación", originalName);
  await expect(owner.getByRole("status").filter({ hasText: /^Activo$/ })).toBeVisible(active);
  await page.goto(detailUrl);
  return { contractId, detailUrl };
}
