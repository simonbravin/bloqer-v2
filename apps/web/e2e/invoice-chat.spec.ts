import { createServer } from "node:http";
import { expect, test } from "@playwright/test";
import { withIntakeOriginal } from "./fixtures/intake-original";
import { signInAs } from "./fixtures/jobsite-log-draft";

// Opt-in pilot with the same isolated SQL and storage transport as authenticated smoke.
// The adapter is routed to this loopback stub. Only synthetic invoices are submitted.
test.skip(process.env.BLOQER_INVOICE_CHAT_E2E !== "1", "Requires the local invoice chat fixture");
test.use({ locale: "es-AR", channel: process.env.PLAYWRIGHT_CHANNEL || undefined });
test.describe.configure({ timeout: 180_000, retries: 0 });
for (const width of [1280, 360, 768]) {
  test("chat reviews the original and confirms a single draft at " + width, async ({ page, context, baseURL }, info) => {
    const app = new URL(baseURL!);
    if (app.hostname !== "127.0.0.1" || process.env.CI !== "true" ||
      process.env.BLOQER_AI_BASE_URL !== "http://127.0.0.1:" + (Number(app.port) + 20000) + "/v1") throw Error("Se requiere la demo local aislada.");
    page.setDefaultTimeout(30_000);
    page.setDefaultNavigationTimeout(75_000);
    await page.setViewportSize({ width, height: 860 });
    let reads = 0, general = 0;
    const stub = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const part of req) chunks.push(part);
      const data = JSON.parse(Buffer.concat(chunks).toString());
      if (req.url !== "/v1/chat/completions" || data.tools?.length || data.response_format?.json_schema?.name !== "supplier_invoice_preview") {
        res.writeHead(400).end(); return;
      }
      reads++;
      const fields = {
        documentKind: "INVOICE", currency: "ARS", invoiceLetter: "A", supplierName: "PROVEEDOR DEMO SRL",
        supplierTaxId: null, buyerTaxId: null, fiscalReference: "0001-00004568",
        issueDate: "2026-12-15", dueDate: "2026-12-30", pricesIncludeTax: false, hasUnsupportedTaxes: false,
        iibbPerceptionRate: "0", iibbPerceptionAmount: "0.00", subtotal: "100000.00", taxTotal: "21000.00", total: "121000.00",
        lines: [{ description: "Cemento 50 kg", quantity: "10", unitPrice: "10000", discountPercent: "0", taxRate: "21" }],
      };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ id: "local", model: "local", choices: [{ index: 0, finish_reason: "stop",
        message: { role: "assistant", content: JSON.stringify(fields) } }] }));
    });
    await new Promise<void>((resolve, reject) => stub.on("error", reject).listen(Number(app.port) + 20000, "127.0.0.1", resolve));
    try {
      await withIntakeOriginal(context, baseURL!, info.outputPath("original.pdf"), async () => {
        await page.route("**/api/ai/chat", route => { general++; return route.abort(); });
        await signInAs(page, process.env.E2E_USER_EMAIL!);
        const project = width === 768;
        if (project) await page.goto("/proyectos/a0000010-0000-4000-8000-000000000010/facturas-proveedor", { timeout: 75_000 });
        const start = page.getByRole("button", { name: "Preguntale a Bloqer", exact: true });
        await expect(start).toBeVisible({ timeout: 30_000 });
        await start.click();
        await expect(page.getByTestId("bloqer-ai-input")).toBeVisible({ timeout: 10_000 });
        if (width === 1280) {
          await page.getByTestId("bloqer-ai-input").fill("Quiero cargar una factura");
          await page.getByTestId("bloqer-ai-send").click();
        } else await page.getByRole("button", { name: "Cargar factura", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "Cargar factura" });
        if (!project) {
          await dialog.locator("#chat-invoice-target").click({ timeout: 60_000 });
          await page.getByRole("option", { name: /Sin obra/ }).click();
        }
        await dialog.getByLabel("Archivo de la factura").setInputFiles({
          name: "factura-demo.pdf", mimeType: "application/pdf",
          buffer: Buffer.from("%PDF-1.7\nSIN VALIDEZ FISCAL " + width + " " + Date.now() + "\n%%EOF"),
        });
        expect(reads).toBe(0);
        const [response] = await Promise.all([
          page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/ai/supplier-invoice-preview", { timeout: 60_000 }),
          dialog.getByRole("button", { name: "Leer comprobante", exact: true }).click(),
        ]);
        expect(response.status()).toBe(200);
        await expect(dialog.locator("#chat-supplier")).toContainText(/proveedor demo/i, { timeout: 60_000 });
        expect(reads).toEqual(1);
        await expect(dialog.getByRole("button", { name: "Confirmar y crear borrador" })).toHaveCount(0);
        expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
        await page.screenshot({ path: info.outputPath("review.png") });
        const save = dialog.getByRole("button", { name: "Guardar revisión y continuar" });
        await expect(save).toBeDisabled();
        await dialog.getByRole("checkbox", { name: /Verifiqué que la factura/ }).check();
        if (project) {
          await expect(save).toBeDisabled();
          await dialog.getByLabel("Partida EDT", { exact: true }).click();
          await page.getByRole("option").first().click();
          const cost = dialog.getByLabel("Tipo de costo", { exact: true });
          if (await cost.isVisible()) {
            await cost.click();
            await page.getByRole("option").first().click();
          }
        }
        await save.click();
        const confirm = dialog.getByRole("button", { name: "Confirmar y crear borrador" });
        await expect(confirm).toBeVisible({ timeout: 40_000 });
        await dialog.getByRole("button", { name: "Corregir datos" }).click();
        await expect(confirm).toHaveCount(0);
        await dialog.getByLabel("Vencimiento").fill("2026-12-31");
        await save.click();
        await expect(dialog.getByText(/31\/12\/2026/)).toBeVisible();
        await page.screenshot({ path: info.outputPath("confirm.png") });
        await confirm.click();
        await expect(dialog.getByRole("link", { name: "Abrir borrador" })).toHaveAttribute("href", project ? /^\/proyectos\/a0000010-0000-4000-8000-000000000010\/facturas-proveedor\/[a-f0-9-]+$/ : /^\/finanzas\/facturas-proveedor\/[a-f0-9-]+$/, { timeout: 45_000 });
        await expect(confirm).toHaveCount(0);
        expect(general).toEqual(0);
        expect(reads).toEqual(1);
      });
    } catch (error) {
      await page.screenshot({ path: info.outputPath("failure.png") }).catch(() => {});
      throw error;
    } finally {
      stub.closeAllConnections();
      await new Promise<void>(resolve => stub.close(() => resolve()));
    }
  });
}
