import type { PurchaseReceiptDocumentPreview } from "@bloqer/ai";
import { expect, test } from "./fixtures";

const projectId = "a0000010-0000-4000-8000-000000000010";
test("remito review preserves a partial draft and retries its original without creating another receipt", async ({ page }, testInfo) => {
  const index = ["desktop", "tablet", "phone"].indexOf(testInfo.project.name);
  expect(index).toBeGreaterThanOrEqual(0);
  const id = (number: number) => `a0000a30-0000-4000-8000-${String(number).padStart(12, "0")}`;
  const orderId = id(10 + index), lineId = id(20 + index * 2), documentId = id(900 + index);
  const newPath = `/proyectos/${projectId}/ordenes-compra/${orderId}/recepciones/nueva`;
  const fileName = `remito-${testInfo.project.name}.pdf`;
  const original = Buffer.from("%PDF-1.7\nSYNTHETIC RECEIPT ORIGINAL\n%%EOF");
  let reads = 0, creates = 0, puts = 0, confirms = 0;
  let releaseRetryUpload!: () => void;
  const retryUpload = new Promise<void>(resolve => { releaseRetryUpload = resolve; });
  const uploads: Array<{ linkedEntityId: string; linkedEntityType: string; category: string; idempotencyKey: string; originalFileName: string }> = [];
  page.on("request", request => {
    if (request.method() === "POST" && new URL(request.url()).pathname === newPath) creates++;
  });
  await page.route("**/api/ai/purchase-receipt-preview", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { enabled: true } });
    reads++;
    expect(route.request().postData()).toContain(orderId);
    const preview: PurchaseReceiptDocumentPreview = {
      documentKind: "DELIVERY_NOTE", supplierName: "Proveedor de prueba", documentNumber: "R-TEST", receiptDate: null,
      lines: [{ description: "Material leído", quantity: "3.5000", unit: reads === 1 ? "caja" : "un" }, { description: "Renglón ilegible", quantity: null, unit: null }],
      blockingReasons: [], warnings: ["Completá la fecha desconocida; excluí o revisá el renglón ilegible."],
    };
    return route.fulfill({ json: { preview } });
  });
  await page.route("**/api/documents/initiate-upload", async route => {
    const payload = route.request().postDataJSON(); uploads.push(payload);
    expect(payload.projectId).toBe(projectId); expect(payload.linkedEntityType).toBe("PURCHASE_RECEIPT");
    expect(payload.category).toBe("RECEIPT"); expect(payload.originalFileName).toBe(fileName);
    return route.fulfill({ json: { documentId, uploadUrl: "https://storage.example.test/receipt-original", storageConfigured: true, status: "UPLOADING" } });
  });
  await page.route("https://storage.example.test/receipt-original", async route => {
    puts++;
    expect(route.request().postDataBuffer()).toEqual(original);
    if (puts === 1) return route.abort("failed");
    await retryUpload;
    return route.fulfill({ status: 201 });
  });
  await page.route(`**/api/documents/${documentId}/confirm`, async route => { confirms++; return route.fulfill({ json: { ok: true } }); });
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(process.env.E2E_USER_EMAIL!);
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 30_000 });
  await page.goto(newPath);
  const main = page.getByRole("main");
  await expect(main).toHaveCount(1);
  await expect(main).toBeVisible();
  await main.getByRole("button", { name: "Leer remito desde archivo", exact: true }).click();
  await main.getByLabel("Archivo de remito", { exact: true }).setInputFiles({ name: fileName, mimeType: "application/pdf", buffer: original });
  await expect(main.getByRole("link", { name: "Abrir original seleccionado", exact: true })).toHaveAttribute("href", /^blob:/);
  await main.getByRole("button", { name: "Leer remito", exact: true }).click();
  const mapping = main.getByLabel("Vincular renglón 1", { exact: true });
  await mapping.selectOption(lineId);
  await main.getByLabel("Vincular renglón 2", { exact: true }).selectOption("exclude");
  const apply = main.getByRole("button", { name: "Aplicar remito al formulario", exact: true });
  await expect(apply).toBeDisabled();
  await expect(main.getByText(/Unidad distinta o desconocida:/)).toBeVisible();
  await main.getByRole("button", { name: "Leer remito", exact: true }).click();
  await expect(mapping).toHaveValue("");
  await mapping.selectOption(lineId);
  await main.getByLabel("Vincular renglón 2", { exact: true }).selectOption("exclude");
  await main.getByRole("checkbox", { name: "Revisé el original, las unidades, correspondencias y exclusiones.", exact: true }).check();
  await apply.click();
  const date = main.getByLabel("Fecha de recepción", { exact: true });
  await expect(date).toHaveValue("");
  const quantity = main.getByLabel(`Cantidad recibida de Material A remito ${testInfo.project.name}`, { exact: true });
  const excluded = main.getByLabel(`Cantidad recibida de Material B remito ${testInfo.project.name}`, { exact: true });
  await quantity.focus(); await expect(quantity).toHaveValue("3,5000"); await quantity.blur();
  await excluded.focus(); await expect(excluded).toHaveValue("0,0000"); await excluded.blur();
  const queuedOriginal = main.getByRole("listitem").filter({ hasText: fileName });
  await expect(queuedOriginal).toHaveCount(1);
  await expect(queuedOriginal.getByText(`${fileName} · ${original.length} B`, { exact: true })).toBeVisible();
  const save = main.getByRole("button", { name: "Guardar borrador", exact: true });
  await expect(save).toBeDisabled();
  await date.fill("2026-11-30");
  const review = main.getByRole("checkbox", { name: /Revisé la fecha, las cantidades y el depósito contra el remito/ });
  await review.check();
  await quantity.focus(); await quantity.fill("3,25"); await quantity.blur();
  await expect(review).not.toBeChecked(); await expect(save).toBeDisabled();
  await quantity.focus(); await quantity.fill("3,5"); await quantity.blur(); await review.check();
  await save.click();
  await expect(main.getByText("1 archivo no pudo subirse. La recepción quedó guardada. Podés reintentar o abrirla.", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(main.getByRole("button", { name: "Guardar borrador", exact: true })).toHaveCount(0);
  const detailHref = await main.getByRole("link", { name: "Ver recepción", exact: true }).getAttribute("href");
  expect(detailHref).toBe(`/proyectos/${projectId}/recepciones/${uploads[0]!.linkedEntityId}`);
  expect(creates).toBe(1);
  await main.getByRole("button", { name: "Reintentar pendientes", exact: true }).click();
  try {
    await expect.poll(() => puts).toBe(2);
    await expect(main.getByRole("button", { name: "Subiendo…", exact: true })).toBeDisabled();
    await expect(main.getByRole("link", { name: "Ver recepción", exact: true })).toHaveAttribute("href", detailHref!);
    await expect(main.getByRole("button", { name: "Guardar borrador", exact: true })).toHaveCount(0);
    expect(creates).toBe(1);
  } finally { releaseRetryUpload(); }
  await expect(page).toHaveURL(new RegExp(`${detailHref}$`), { timeout: 30_000 });
  expect(creates).toBe(1); expect(puts).toBe(2); expect(confirms).toBe(1); expect(reads).toBe(2);
  expect(uploads).toHaveLength(2); expect(uploads[1]).toEqual(uploads[0]);
  await page.reload();
  await expect(main.getByRole("button", { name: "Confirmar recepción", exact: true })).toBeVisible();
  await expect(date).toHaveValue("2026-11-30");
  await quantity.focus(); await expect(quantity).toHaveValue("3,5000"); await quantity.blur();
  await excluded.focus(); await expect(excluded).toHaveValue("0,0000"); await excluded.blur();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // A fresh visit still resumes the stored draft; only the in-progress create
  // keeps its local evidence queue through Server Action revalidation.
  await page.goto(newPath);
  await expect(page).toHaveURL(new RegExp(`${detailHref}$`), { timeout: 30_000 });
  expect(creates).toBe(1);
});
