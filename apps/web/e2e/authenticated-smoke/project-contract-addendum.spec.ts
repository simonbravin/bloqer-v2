import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { confirm, createActiveDemoContract, pdf, upload, verifyOriginal } from "../fixtures/client-contract";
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
      const { contractId, detailUrl } = await createActiveDemoContract(page, owner, list, originalName, original, schedule);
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
