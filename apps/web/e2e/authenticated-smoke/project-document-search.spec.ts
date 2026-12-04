import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { withIntakeOriginal } from "../fixtures/intake-original";
import { expect, test } from "./fixtures";

const projectId = "a0000010-0000-4000-8000-000000000010";
const library = `/proyectos/${projectId}/documentos`;

async function uploadVersion(page: Page, name: string, bytes: Buffer, previous?: string) {
  const response = await page.request.post("/api/documents/initiate-upload", { data: {
    projectId, originalFileName: name, sizeBytes: bytes.length, mimeType: "application/pdf", category: "TECHNICAL",
    idempotencyKey: randomUUID(), replacesAttachmentId: previous,
  } });
  expect(response.ok(), await response.text()).toBeTruthy();
  const { documentId, uploadUrl } = await response.json() as { documentId: string; uploadUrl: string };
  const uploadStatus = await page.evaluate(async ({ url, body }) => {
    const file = Uint8Array.from(atob(body), char => char.charCodeAt(0));
    return (await fetch(url, { method: "PUT", headers: { "Content-Type": "application/pdf", "If-None-Match": "*" }, body: file })).status;
  }, { url: uploadUrl, body: bytes.toString("base64") });
  expect(uploadStatus).toBe(200);
  const confirm = await page.request.post(`/api/documents/${documentId}/confirm`);
  expect(confirm.ok(), await confirm.text()).toBeTruthy();
  return documentId;
}

test("una pregunta recupera la página de su revisión y retirar el PDF invalida la cita", async ({ page, context, baseURL }, info) => {
  test.setTimeout(260_000);
  test.skip(info.project.name !== "desktop", "El recorrido usa dos revisiones de un mismo original sintético.");
  const name = `Pliego de juntas ${randomUUID().slice(0, 8)}.pdf`;
  const source = await context.newPage();
  async function pliego(thickness: number) {
    await source.setContent(`<h1>Pliego de obra</h1><p>Alcance general.</p>
      <div style="break-before:page">La junta hidroexpansiva del muro norte debe tener ${thickness} milimetros de espesor.</div>`);
    return source.pdf();
  }
  const oldPdf = await pliego(18), newPdf = await pliego(24);
  await source.close();
  await withIntakeOriginal(context, baseURL!, info.outputPath("pliego.pdf"), async () => {
    await page.goto(`/login?callbackUrl=${encodeURIComponent(library)}`);
    await page.getByLabel("Email", { exact: true }).fill(process.env.E2E_USER_EMAIL!);
    await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
    await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${library}$`), { timeout: 90_000 });
    const first = await uploadVersion(page, name, oldPdf);
    async function include(id: string) {
      await page.goto(`${library}/${id}`);
      await page.getByRole("button", { name: "Incluir en la búsqueda", exact: true }).click();
      await expect(page.getByText("Esta versión está incluida. Páginas disponibles: 2.")).toBeVisible({ timeout: 45_000 });
    }
    await include(first);
    const second = await uploadVersion(page, name, newPdf, first);
    const currentLink = `${library}/${second}/paginas/2`;
    expect((await page.request.get(`${currentLink}/original`)).status()).toBe(404);
    await include(second);
    await page.goto(library);
    await page.getByRole("link", { name: "Buscar en documentos", exact: true }).click();
    await page.getByLabel("¿Qué necesitás encontrar?").fill("¿Qué espesor debe tener la junta hidroexpansiva del muro norte?");
    await page.getByRole("button", { name: "Buscar pasajes" }).click();
    const current = page.locator(`a[href="${currentLink}"]`);
    await expect(current).toBeVisible();
    await expect(current.locator("..")).toContainText("24 milimetros");
    await expect(page.locator(`a[href="${library}/${first}/paginas/2"]`)).toHaveCount(0);
    await page.getByLabel("Incluir versiones archivadas").check();
    await page.getByRole("button", { name: "Buscar pasajes" }).click();
    const historic = page.locator(`a[href="${library}/${first}/paginas/2"]`);
    await expect(historic.locator("..")).toContainText("18 milimetros");
    await current.click();
    await expect(page.getByRole("heading", { name: `${name} · página 2` })).toBeVisible();
    const original = page.getByRole("link", { name: "Abrir página en el PDF original" });
    const originalUrl = (await original.getAttribute("href"))!;
    expect(originalUrl).toBe(`${currentLink}/original#page=2`);
    const full = await page.request.get(originalUrl);
    expect(full.headers()["cache-control"]).toContain("no-store");
    expect(await full.body()).toEqual(newPdf);
    const partial = await page.request.get(originalUrl, { headers: { Range: "bytes=0-7" } });
    expect(partial.status()).toBe(206);
    expect(await partial.body()).toEqual(newPdf.subarray(0, 8));
    await page.getByRole("link", { name: "Ver detalle de esta versión" }).click();
    await page.getByRole("button", { name: "Retirar de la búsqueda" }).click();
    await expect(page.getByRole("button", { name: "Incluir en la búsqueda" })).toBeVisible();
    expect((await page.request.get(originalUrl)).status()).toBe(404);
    const previousOriginal = await page.request.get(`${library}/${first}/paginas/2/original`);
    expect(await previousOriginal.body()).toEqual(oldPdf);
    await page.goto(`${library}/buscar`);
    await page.getByLabel("¿Qué necesitás encontrar?").fill("hidroexpansiva");
    await page.getByRole("button", { name: "Buscar pasajes" }).click();
    await expect(page.getByRole("region", { name: "Resultados de la búsqueda" })).toBeVisible();
    await expect(page.locator(`a[href="${currentLink}"]`)).toHaveCount(0);
  });
});
