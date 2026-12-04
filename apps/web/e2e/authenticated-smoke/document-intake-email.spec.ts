import { createHash, randomUUID } from "node:crypto";
import { mailbox, signedDelivery } from "../fixtures/intake-email.mjs";
import { withIntakeOriginal } from "../fixtures/intake-original";
import { signInAs } from "../fixtures/jobsite-log-draft";
import { expect, test } from "./fixtures";

test("Finanzas revisa un único ingreso por correo y abre el mismo PDF después del reintento", async ({ page, context, request, baseURL }, info) => {
  test.skip(info.project.name !== "desktop", "Una entrega y su reintento para el mismo comprobante.");
  test.setTimeout(120_000);
  const emailId = randomUUID();
  const attachmentId = randomUUID();
  const fileName = "Comprobante por correo " + emailId.slice(0, 8) + ".pdf";
  const sheet = await context.newPage();
  let bytes: Buffer;
  try {
    await sheet.setContent('<html lang="es"><meta charset="utf-8"><h1>Comprobante de prueba</h1><p>Proveedor Demo · Bloqer Demo Construcciones</p>' +
      '<p>Un insumo de muestra · Total ARS 1,01</p><p>Original sintético para Ingreso documental. Sin validez fiscal.</p></html>');
    bytes = await sheet.pdf({ format: "A4" });
  } finally { await sheet.close(); }

  await withIntakeOriginal(context, baseURL!, info.outputPath(fileName), async () => {
    await signInAs(page, "finance-ci@example.invalid");
    await page.goto("/ingreso-documental");
    const main = page.getByRole("main");
    const address = main.getByRole("link", { name: mailbox, exact: true });
    await expect(address).toHaveAttribute("href", "mailto:" + mailbox);
    const row = main.getByRole("listitem").filter({ has: page.getByText(fileName, { exact: true }) });
    await expect(row).toHaveCount(0);

    const delivery = signedDelivery(emailId, attachmentId, fileName);
    const endpoint = "/api/integrations/document-intake/email";
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await request.post(endpoint, delivery);
      expect(result.status()).toBe(204);
    }
    await page.reload();
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Pendiente de revisión");
    await info.attach("bandeja-finanzas", { contentType: "image/png", body: await row.screenshot() });
    await row.getByRole("link", { name: "Revisar", exact: true }).click();
    await expect(page).toHaveURL(/\/ingreso-documental\/[a-f0-9-]{36}$/, { timeout: 45_000 });
    await expect(main.getByRole("heading", { name: fileName, level: 1, exact: true })).toBeVisible();
    await expect(main.getByText(/Comprobante sin obra.*Revisión 0/)).toBeVisible();
    await main.getByRole("button", { name: "Consultar original", exact: true }).click();
    const original = main.getByRole("link", { name: "Ver o descargar original (otra pestaña)", exact: true });
    await expect(original).toBeVisible();
    await info.attach("revision-del-original", { contentType: "image/png", body: await page.screenshot() });
    const href = await original.getAttribute("href");
    expect(href).toBeTruthy();
    const [opened] = await Promise.all([
      context.waitForEvent("response", response => response.url() === href && response.request().isNavigationRequest()),
      original.click(),
    ]);
    expect(opened.status()).toBe(200);
    expect(opened.headers()["content-type"]).toBe("application/pdf");
    // In headless Chromium the PDF navigation can hand off to a viewer or to Downloads.
    // Read the exact opened URL from this browser context in both cases.
    const hash = await original.evaluate(async element => {
      const result = await fetch((element as HTMLAnchorElement).href);
      if (!result.ok) throw new Error("No se pudo abrir el PDF de Finanzas.");
      const digest = await crypto.subtle.digest("SHA-256", await result.arrayBuffer());
      return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    });
    expect(hash).toBe(createHash("sha256").update(bytes).digest("hex"));
    await info.attach("entrega-verificada", { contentType: "application/json",
      body: JSON.stringify({ intakeId: new URL(page.url()).pathname.split("/").pop(), fileName, attempts: 2, sha256: hash }) });
  }, { emailId, attachmentId, fileName, bytes });
});
