import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import type { Locator, Page, TestInfo } from "@playwright/test";
import { withIntakeOriginal } from "../fixtures/intake-original";
import { signInAs } from "../fixtures/jobsite-log-draft";
import { expect, test } from "./fixtures";

const list = "/proyectos/a0000010-0000-4000-8000-000000000010/contratos";
const active = { timeout: 75_000 };
const reason = "Ampliación del frente norte y extensión de quince días";
const originalName = "contrato-original-firmado-demo.pdf";
const addendumName = "primera-adenda-firmada-demo.pdf";

function dates() {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());
  const [year, month] = today.split("-").map(Number);
  const end = new Date(Date.UTC(year!, month!, 0));
  const last = end.toISOString().slice(0, 10);
  end.setUTCDate(end.getUTCDate() + 15);
  return { start: today.slice(0, 7) + "-01", effective: today, end: last, extended: end.toISOString().slice(0, 10) };
}
const displayDate = (date: string) => date.split("-").reverse().join("/");

async function pdf(page: Page, info: TestInfo, name: string, title: string, conditions: string[]) {
  await page.setContent(`<html lang="es"><meta charset="utf-8"><body style="padding:40px;font:16px Arial;line-height:1.7">
    <h1>${title}</h1><p>Obra Demo Norte · Bloqer Demo Construcciones y Cliente Demo SA.</p>
    ${conditions.map(line => `<p>${line}</p>`).join("")}
    <p>Constancia de firma simulada por ambas partes para el piloto de Bloqer.</p></body></html>`);
  const path = info.outputPath(name);
  const bytes = await page.pdf({ path, format: "A4" });
  await info.attach(name, { path, contentType: "application/pdf" });
  return bytes;
}

async function upload(page: Page, section: Locator, name: string, bytes: Buffer) {
  await section.getByRole("button", { name: "Adjuntar PDF", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Adjuntar PDF original", exact: true });
  await dialog.locator('input[type="file"][accept*="application/pdf"]').setInputFiles({ name, mimeType: "application/pdf", buffer: bytes });
  await dialog.getByRole("button", { name: "Subir adjunto", exact: true }).click();
  await expect(dialog).toHaveCount(0, active);
}

async function verifyOriginal(page: Page, label: string, original: Buffer) {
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

async function confirm(page: Page, section: Locator, action: string, label: string, expectedOriginal?: string) {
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

test("el jefe prepara la primera adenda y otro usuario aprueba y registra el original firmado", async ({ page, context, browser, baseURL }, info) => {
  test.skip(info.project.name !== "desktop", "Este recorrido registra un único contrato y revisa esa misma ficha a tres anchos.");
  test.setTimeout(360_000);
  const schedule = dates();
  const original = await pdf(page, info, originalName, "Contrato de obra original", [
    "Monto contratado: ARS 12.000.000,00.", `Plazo de obra: ${displayDate(schedule.start)} a ${displayDate(schedule.end)}.`,
  ]);
  const amendment = await pdf(page, info, addendumName, "Primera adenda al contrato de obra", [
    reason + ".", "Variación: ARS 850.000,25. Monto resultante: ARS 12.850.000,25.",
    `Vigencia pactada: ${displayDate(schedule.effective)}. Nuevo fin de obra: ${displayDate(schedule.extended)}.`,
  ]);
  const ownerContext = await browser.newContext({ baseURL, viewport: page.viewportSize() });
  const owner = await ownerContext.newPage();
  try {
    await withIntakeOriginal([context, ownerContext], baseURL!, info.outputPath("objeto-de-prueba.pdf"), async () => {
      await Promise.all([signInAs(page, "docs-pm@bloqer.demo"), signInAs(owner, process.env.E2E_USER_EMAIL!)]);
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
      const terms = page.getByRole("region", { name: "Condiciones contractuales" });
      await expect(terms.getByRole("group", { name: "Monto vigente", exact: true })).toContainText("12.000.000,00");
      const contractDocument = await verifyOriginal(page, "Abrir PDF del contrato", original);
      await page.getByRole("link", { name: "Preparar adenda", exact: true }).click();
      await expect(page).toHaveURL(url => url.pathname === new URL(detailUrl).pathname + "/adendas/nueva", active);
      await page.getByLabel("Motivo de la adenda", { exact: true }).fill(reason);
      await page.getByLabel("Variación del monto (ARS)", { exact: true }).fill("850000,25");
      await page.getByLabel("Vigencia pactada", { exact: true }).fill(schedule.effective);
      await page.getByLabel("Nueva fecha de fin (opcional)", { exact: true }).fill(schedule.extended);
      await page.getByRole("button", { name: "Guardar borrador", exact: true }).click();
      await expect(page).toHaveURL(detailUrl, active);
      const proposal = page.getByRole("article").filter({ hasText: reason });
      const anchor = await proposal.getAttribute("id");
      expect(anchor).toMatch(/^adenda-[0-9a-f-]{36}$/);
      const addendumId = anchor!.slice("adenda-".length);
      await expect(proposal.getByRole("group", { name: "Monto resultante" })).toContainText("12.850.000,25");
      await confirm(page, proposal, "Enviar a revisión", "Confirmar envío");
      await expect(proposal.getByRole("status").filter({ hasText: /^En revisión$/ })).toBeVisible(active);
      await expect(proposal.getByRole("button", { name: "Aprobar adenda" })).toHaveCount(0);
      await owner.goto(detailUrl);
      const reviewed = owner.getByRole("article").filter({ hasText: reason });
      await confirm(owner, reviewed, "Aprobar adenda", "Confirmar aprobación");
      await expect(reviewed.getByRole("status").filter({ hasText: /^Aprobada$/ })).toBeVisible(active);
      const ownerTerms = owner.getByRole("region", { name: "Condiciones contractuales" });
      await expect(ownerTerms.getByRole("group", { name: "Monto vigente", exact: true })).toContainText("12.000.000,00");
      await expect(ownerTerms.getByRole("group", { name: "Fecha de fin vigente", exact: true })).toContainText(displayDate(schedule.end));
      await expect(reviewed.getByRole("button", { name: "Registrar firma" })).toBeDisabled();
      await upload(owner, reviewed, addendumName, amendment);
      await confirm(owner, reviewed, "Registrar firma", "Confirmar firma", addendumName);
      await expect(reviewed.getByRole("status").filter({ hasText: /^Firmada$/ })).toBeVisible(active);
      await page.goto(detailUrl);
      await expect(terms.getByRole("group", { name: "Monto original", exact: true })).toContainText("12.000.000,00");
      await expect(terms.getByRole("group", { name: "Monto vigente", exact: true })).toContainText("12.850.000,25");
      await expect(terms.getByRole("group", { name: "Fecha de fin vigente", exact: true })).toContainText(displayDate(schedule.extended));
      await expect(proposal.getByRole("group", { name: "Fin anterior" })).toContainText(displayDate(schedule.end));
      await expect(proposal.getByRole("group", { name: "Fin resultante" })).toContainText(displayDate(schedule.extended));
      expect(await verifyOriginal(page, "Abrir PDF del contrato", original)).toBe(contractDocument);
      const addendumDocument = await verifyOriginal(page, "Abrir PDF de la adenda", amendment);
      expect(addendumDocument).not.toBe(contractDocument);
      const history = page.getByRole("region", { name: "Historial contractual" });
      await expect(history.getByRole("listitem").filter({ hasText: "Adenda enviada a revisión" })).toContainText("Jefe de obra Demo");
      await expect(history.getByRole("listitem").filter({ hasText: "Adenda aprobada" })).toContainText("Usuario Guía Demo");
      await expect(history.getByRole("listitem").filter({ hasText: "Firma de la adenda registrada" })).toContainText("Usuario Guía Demo");

      for (const [width, height] of [[1440, 1000], [768, 1024], [390, 844]] as const) {
        await page.setViewportSize({ width, height });
        const surface = page.locator(".shell-page").last();
        expect(await surface.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        for (const [label, section] of [["condiciones", terms], ["adenda", proposal], ["historial", history]] as const) {
          await section.scrollIntoViewIfNeeded();
          const path = info.outputPath(`${label}-${width}.png`);
          await section.screenshot({ path, animations: "disabled" });
          await info.attach(`${label}-${width}`, { path, contentType: "image/png" });
        }
      }
      const record = {
        projectId: list.split("/")[2], contractId, addendumId, detailPath: new URL(detailUrl).pathname,
        client: "Cliente Demo SA", currency: "ARS", originalAmount: "12000000.00", variation: "850000.25",
        effectiveAmount: "12850000.25", extensionDays: 15, dates: schedule,
        contract: { file: originalName, href: contractDocument, sha256: createHash("sha256").update(original).digest("hex") },
        addendum: { file: addendumName, href: addendumDocument, sha256: createHash("sha256").update(amendment).digest("hex") },
      };
      const manifest = info.outputPath("contrato-y-primera-adenda.json");
      await writeFile(manifest, JSON.stringify(record, null, 2), "utf8");
      await info.attach("Contrato y primera adenda", { path: manifest, contentType: "application/json" });
    });
  } finally { await ownerContext.close(); }
});
