import { createHash } from "node:crypto";
import { multiOrderPilotFixture } from "@bloqer/database/multi-order-pilot-fixture";
import type { Page } from "@playwright/test";
import { withIntakeOriginal } from "../fixtures/intake-original";
import { expect, test } from "./fixtures";

const fixture = multiOrderPilotFixture("ingreso-documental");
const codes = [`OC-${fixture.firstNumber}`, `OC-${fixture.firstNumber + 1}`];
const inbox = "/ingreso-documental?projectId=a0000010-0000-4000-8000-000000000010";
const description = "Árido seleccionado del comprobante";

function payableBalance(page: Page) {
  return page.getByRole("main").getByText(/^Saldo pendiente:/).filter({ visible: true }).locator("span");
}

async function readOriginal(page: Page) {
  await page.getByRole("button", { name: "Consultar original", exact: true }).click();
  const link = page.getByRole("link", { name: /Ver o descargar original/ });
  await expect(link).toBeVisible();
  return link.evaluate(async element => {
    const url = new URL((element as HTMLAnchorElement).href);
    if (url.hostname !== "isolated-browser-fixture.00000000000000000000000000000000.r2.cloudflarestorage.com") throw Error("Se esperaba el original de la demo.");
    const response = await fetch(url);
    if (!response.ok) throw Error("No se pudo leer el original.");
    const bytes = await response.arrayBuffer();
    const hash = await crypto.subtle.digest("SHA-256", bytes);
    return { path: url.pathname, size: bytes.byteLength, sha256: Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("") };
  });
}

test.describe.configure({ timeout: 300_000 });
test("Finanzas conserva el original y el reparto de dos OC, y emite una sola CxP", async ({ page, context, baseURL }, info) => {
  test.skip(info.project.name !== "desktop", "Una emisión por el par de órdenes reservado.");
  const fileName = `Factura demo ${codes.join(" y ")}.pdf`;
  const document = await context.newPage();
  await document.setContent(`<h1>Factura A de prueba</h1><p>${codes[0]} · ${description} · 3 × 33,39 · IVA 21%</p>
    <p>${codes[1]} · Material OC-DEMO-B · 1 × 200,17 · IVA 10,5%</p><p>Neto 300,34 · IVA 42,06 · Percepción 9,01 · Total ARS 351,41</p>`);
  const bytes = await document.pdf();
  await document.close();
  await withIntakeOriginal(context, baseURL!, info.outputPath("original.pdf"), async () => {
    await page.goto(`/login?callbackUrl=${encodeURIComponent(inbox)}`);
    await page.getByLabel("Email", { exact: true }).fill("finance-ci@example.invalid");
    await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
    await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
    await expect(page).toHaveURL(url => url.pathname === "/ingreso-documental", { timeout: 90_000 });
    await page.locator('input[type="file"]').setInputFiles({ name: fileName, mimeType: "application/pdf", buffer: bytes });
    await expect(page.locator("progress")).toHaveAttribute("value", "100", { timeout: 60_000 });
    await page.getByRole("link", { name: "Abrir ingreso", exact: true }).click();
    await expect(page.getByRole("heading", { name: fileName })).toBeVisible({ timeout: 60_000 });
    const intakeUrl = page.url();
    const original = await readOriginal(page);
    expect(original.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    expect(original.size).toBe(bytes.length);

    await page.getByLabel("Proveedor o empleado", { exact: true }).click();
    await page.getByRole("option", { name: /Proveedor Demo/i }).first().click();
    await page.getByLabel("Letra del comprobante", { exact: true }).click();
    await page.getByRole("option", { name: "Factura A", exact: true }).click();
    await page.getByLabel("Fecha de emisión", { exact: true }).fill("2026-12-02");
    await page.getByLabel("Vencimiento", { exact: true }).fill("2027-01-02");
    await page.getByLabel("Descripción", { exact: true }).fill(description);
    const quantity = page.getByLabel("Cantidad", { exact: true });
    await quantity.click();
    await quantity.fill("3");
    await quantity.press("Tab");
    await expect(quantity).toHaveValue("3,00");
    const price = page.getByLabel("P. unit.", { exact: true });
    await price.fill("33,39");
    await price.press("Tab");
    await expect(price).toHaveValue("33,39");
    await page.getByLabel("Orden de compra (opcional)", { exact: true }).click();
    await page.getByRole("option", { name: "Contra varias OC", exact: true }).click();
    for (const code of codes) {
      await page.getByLabel("Buscar orden de compra", { exact: true }).click();
      await page.getByRole("option", { name: code, exact: true }).click();
      await page.getByRole("button", { name: new RegExp(`^Vincular .* de ${code}$`) }).click();
    }
    await page.getByRole("button", { name: "Aplicar sugerencia", exact: true }).click();
    const first = page.getByLabel(`Percepción de ${codes[0]}`);
    const second = page.getByLabel(`Percepción de ${codes[1]}`);
    await expect(first).toHaveValue("3,01");
    await second.fill("6,01");
    const confirmation = page.getByRole("checkbox", { name: /Revisé los datos guardados/ });
    await page.getByRole("button", { name: "Guardar revisión", exact: true }).click();
    await expect(page.getByText(/Revisión guardada. Podés retomarla/)).toBeVisible();
    await expect(confirmation).toBeDisabled();
    await first.fill("3,00");
    await page.getByRole("button", { name: "Guardar revisión", exact: true }).click();
    await expect(confirmation).toBeEnabled();
    await page.reload();
    await expect(first).toHaveValue("3,00");
    await expect(second).toHaveValue("6,01");
    await expect(page.getByLabel("Descripción", { exact: true }).first()).toHaveValue(description);
    expect(await readOriginal(page)).toEqual(original);
    await confirmation.check();
    await page.getByRole("button", { name: "Crear borrador", exact: true }).click();
    const result = page.getByRole("link", { name: "Abrir factura existente", exact: true });
    await expect(result).toBeVisible({ timeout: 60_000 });
    await result.click();
    const invoice = page.getByRole("heading", { level: 1, name: /^FP-/ });
    await expect(invoice).toBeVisible({ timeout: 60_000 });
    const invoiceCode = await invoice.innerText();
    const invoiceUrl = page.url();
    const debts = page.getByRole("link", { name: "Ver C×P", exact: true });
    await expect(debts).toHaveCount(0);
    await page.getByRole("link", { name: "Editar reparto", exact: true }).click();
    await expect(first).toHaveValue("3,00");
    await expect(second).toHaveValue("6,01");
    await page.goto(invoiceUrl);
    await page.getByRole("button", { name: "Emitir factura", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Emitir factura", exact: true }).click();
    await expect(payableBalance(page)).toContainText("351,41");
    await expect(debts.first()).toBeVisible();
    expect(new Set(await debts.evaluateAll(nodes => nodes.map(n => (n as HTMLAnchorElement).pathname))).size).toBe(1);
    await debts.first().click();
    await expect(page.getByRole("main")).toContainText("351,41");
    const payableUrl = page.url();
    await page.goto(intakeUrl);
    await expect(page.getByRole("link", { name: "Abrir factura existente" })).toHaveAttribute("href", new URL(invoiceUrl).pathname);
    expect(await readOriginal(page)).toEqual(original);
    await info.attach("comprobante-emitido", { contentType: "application/json", body: JSON.stringify({
      invoiceCode, intake: new URL(intakeUrl).pathname, invoice: new URL(invoiceUrl).pathname, payable: new URL(payableUrl).pathname,
      original, shares: ["3.00", "6.01"], balance: "351.41",
    }, null, 2) });
  });
});

test("Ingreso documental fiscal en USD conserva el original y el FX de una factura y sus dos notas", async ({ page, context, baseURL }, info) => {
  test.skip(info.project.name !== "desktop", "Un juego de comprobantes por ejecución en la demo local.");
  const issued: { code: string; url: string; amount: string }[] = [];
  for (const [index, kind] of ["Factura", "Nota de crédito", "Nota de débito"].entries()) {
    const document = await context.newPage();
    const price = ["100", "10", "5"][index]!;
    const filename = `Demo documental USD ${kind}.pdf`;
    await document.setContent(`<h1>${kind} C · Prueba en USD</h1><p>Servicio demo: 1 × USD ${price}. Sin IVA. Percepción IIBB: 3%.</p>`);
    const bytes = await document.pdf();
    await document.close();
    await withIntakeOriginal(context, baseURL!, info.outputPath(`fiscal-${index}.pdf`), async () => {
      if (!issued.length) {
        await page.goto("/login?callbackUrl=%2Fingreso-documental");
        await page.getByLabel("Email", { exact: true }).fill("finance-ci@example.invalid");
        await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
        await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
      } else await page.goto("/ingreso-documental");
      await expect(page).toHaveURL(url => url.pathname === "/ingreso-documental", { timeout: 90_000 });
      await page.locator('input[type="file"]').setInputFiles({ name: filename, mimeType: "application/pdf", buffer: bytes });
      await page.getByRole("link", { name: "Abrir ingreso", exact: true }).click({ timeout: 60_000 });
      await expect(page.getByRole("heading", { name: filename })).toBeVisible();
      const intakeURL = page.url();
      if (index) {
        await page.getByLabel("Tipo de comprobante", { exact: true }).click();
        await page.getByRole("option", { name: kind, exact: true }).click();
      }
      await page.getByLabel("Moneda del comprobante", { exact: true }).click();
      await page.getByRole("option", { name: /^USD/ }).click();
      const rate = page.getByLabel("Tipo de cambio · ARS por 1 USD", { exact: true });
      await rate.fill("1234,567891");
      await rate.press("Tab");
      await page.getByLabel("Proveedor o empleado", { exact: true }).click();
      await page.getByRole("option", { name: /Proveedor Demo/i }).first().click();
      if (index) {
        await page.getByLabel("Buscar por número de factura", { exact: true }).fill(issued[0]!.code);
        await page.getByLabel("Factura emitida del proveedor", { exact: true }).click();
        await page.getByRole("option", { name: issued[0]!.code, exact: true }).click();
      }
      await page.getByLabel("Letra del comprobante", { exact: true }).click();
      await page.getByRole("option", { name: "Factura C", exact: true }).click();
      await page.getByLabel("Fecha de emisión", { exact: true }).fill("2026-12-03");
      await page.getByLabel("Vencimiento", { exact: true }).fill("2026-12-31");
      await page.getByLabel("Descripción", { exact: true }).fill(`Prueba fiscal USD · ${kind}`);
      const amount = page.getByLabel("P. unit.", { exact: true });
      await amount.fill(price); await amount.press("Tab");
      await page.getByRole("button", { name: "Guardar revisión", exact: true }).click();
      await expect(page.getByRole("status")).toContainText("Revisión guardada", { timeout: 45_000 });
      await page.reload();
      await expect(rate).toHaveValue(/1\.?234,567891/);
      if (index) await expect(page.getByLabel("Factura emitida del proveedor", { exact: true })).toContainText(issued[0]!.code);
      expect((await readOriginal(page)).sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
      await page.getByRole("checkbox", { name: /Revisé los datos guardados/ }).check();
      await page.getByRole("button", { name: "Crear borrador", exact: true }).click();
      const open = index ? "Abrir nota existente" : "Abrir factura existente";
      await page.getByRole("link", { name: open, exact: true }).click({ timeout: 60_000 });
      const code = await page.getByRole("heading", { name: /^(FP|ND|NC)-/, level: 1 }).innerText();
      const issue = `Emitir ${kind.toLowerCase()}`;
      await page.getByRole("button", { name: issue, exact: true }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: issue, exact: true }).click();
      await expect(page.getByRole("button", { name: issue, exact: true })).toHaveCount(0);
      issued.push({ code, url: page.url(), amount: ["103,00", "10,30", "5,15"][index]! });
      if (index !== 1) await expect(payableBalance(page)).toContainText(issued[index]!.amount);
      await page.goto(intakeURL);
      await expect(page.getByRole("link", { name: open, exact: true })).toHaveAttribute("href", new URL(issued[index]!.url).pathname);
      expect((await readOriginal(page)).sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    });
  }
  await page.goto(issued[0]!.url);
  await expect(page.getByRole("main").getByRole("heading", { name: issued[0]!.code, level: 1, exact: true })).toBeVisible();
  await expect(payableBalance(page)).toHaveText(/US\$\s*92,70$/);
  await info.attach("facturas-y-notas-USD", { contentType: "application/json", body: JSON.stringify(issued) });
});
