import { multiOrderPilotFixture } from "@bloqer/database/multi-order-pilot-fixture";
import { expect, test } from "./fixtures";

test("reverses the copy of the two-order invoice and reissues its received quantities", async ({ page }, info) => {
  const pilot = "/ayuda/demo-factura-dos-ordenes?caso=anulacion-ci";
  await page.goto(pilot);
  await page.getByLabel("Email", { exact: true }).fill(process.env.E2E_USER_EMAIL!);
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login(?:[?/]|$)/, { timeout: 30_000 });
  await page.goto(pilot);
  const copy = page.getByRole("region", { name: "Copia para probar la anulación" });
  await expect(copy).toBeVisible();
  // All sizes open the same persistent copy. Only one operator posts its documents.
  if (info.project.name !== "desktop") {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    return;
  }

  test.setTimeout(90_000);
  const invoice = page.getByRole("region", { name: "Factura y cuenta por pagar" });
  const form = page.getByRole("region", { name: "Reparto de la percepción" });
  const credit = page.getByRole("region", { name: "Nota de crédito parcial" });
  const debit = page.getByRole("region", { name: "Nota de débito por diferencia de precio" });
  const { firstNumber } = multiOrderPilotFixture("anulacion-ci");
  const orderCodes = [`OC-${firstNumber}`, `OC-${firstNumber + 1}`] as const;
  const orders = orderCodes.map(name => page.getByRole("group", { name, exact: true }));
  const ledger = page.getByRole("main").getByTestId("pilot-ledger").filter({ visible: true });
  async function issueBill(replacement: boolean) {
    await form.getByLabel(`Percepción para ${orderCodes[0]}`).fill("3,00");
    await form.getByLabel(`Percepción para ${orderCodes[1]}`).fill("6,01");
    await form.getByRole("button", { name: "Confirmar reparto" }).click();
    await expect(form.getByRole("status")).toContainText("Reparto confirmado");
    await form.getByRole("button", { name: replacement ? "Guardar borrador de reemplazo" : "Guardar borrador", exact: true }).click();
    await expect(invoice).toContainText("Borrador guardado");
    await form.getByRole("button", { name: "Emitir factura", exact: true }).click();
    await expect(invoice).toContainText("Emitida");
    await expect(invoice).toContainText(/Saldo de la cuenta por pagar.*351,41/);
  }
  async function cancelFromDetail(href: string, button: "Anular" | "Cancelar pago", error?: RegExp) {
    await page.goto(href);
    await page.getByRole("button", { name: button, exact: true }).click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByRole("textbox").fill("Revisión de la copia de dos órdenes en la demo");
    await dialog.getByRole("button", { name: button === "Anular" ? "Anular comprobante" : "Cancelar pago", exact: true }).click();
    if (error) await expect(dialog.getByRole("alert")).toHaveText(error);
    else await expect(dialog).toHaveCount(0);
    await page.goto(pilot);
  }
  const link = async (name: RegExp) => {
    const href = await copy.getByRole("link", { name }).getAttribute("href");
    expect(href).toMatch(/^\/proyectos\//);
    return href!;
  };
  await issueBill(false);
  const originalHref = await link(/^Abrir factura FP-/);
  await form.getByRole("button", { name: "Registrar pago de $150,00", exact: true }).click();
  await expect(invoice).toContainText(/Saldo de la cuenta por pagar.*201,41/);
  const paymentHref = await link(/^Abrir pago confirmado$/);
  await cancelFromDetail(originalHref, "Anular", /pagos confirmados/);

  await credit.getByLabel("Cantidad a acreditar").fill("1");
  await credit.getByLabel("Percepción a acreditar").fill("1,00");
  await credit.getByRole("button", { name: "Guardar borrador de NC" }).click();
  await expect(credit.getByRole("status")).toContainText("Borrador guardado");
  await credit.getByRole("button", { name: "Emitir nota de crédito" }).click();
  await expect(credit.getByRole("status")).toContainText("Emitida");
  const creditHref = await link(/^Abrir NC-/);
  await cancelFromDetail(originalHref, "Anular", /notas de crédito o débito emitidas/);

  const price = debit.getByLabel("Diferencia neta por unidad");
  await price.fill("10,00");
  await price.press("Tab");
  await debit.getByRole("button", { name: "Guardar borrador de ND" }).click();
  await expect(debit.getByRole("status")).toContainText("Borrador guardado");
  await debit.getByRole("button", { name: "Emitir nota de débito" }).click();
  await expect(debit.getByRole("status")).toContainText("Emitida");
  const debitHref = await link(/^Abrir ND-/);
  const debtHref = await debit.getByRole("link", { name: "Ver cuenta por pagar de la nota" }).getAttribute("href");
  const originalDebt = await invoice.getByRole("link", { name: "Ver cuenta por pagar de la factura" }).getAttribute("href");
  expect(debtHref).not.toBe(originalDebt);
  await expect(invoice).toContainText(/Saldo de la cuenta por pagar.*160,01/);
  await expect(debit).toContainText(/Saldo de la cuenta por pagar propia.*11,05/);
  await expect(ledger).toContainText(/Pagos 1 · Egresos 1.*150,00/);
  await cancelFromDetail(paymentHref, "Cancelar pago");
  await expect(invoice).toContainText(/Saldo de la cuenta por pagar.*310,01/);
  await expect(ledger).toContainText(/Pagos 0 · Egresos 0.*0,00/);
  await cancelFromDetail(creditHref, "Anular");
  await expect(invoice).toContainText(/Saldo de la cuenta por pagar.*351,41/);
  await cancelFromDetail(originalHref, "Anular", /notas de crédito o débito emitidas/); // Only the debit note remains.
  await cancelFromDetail(debitHref, "Anular");
  await expect(debit).toContainText(/Saldo de la cuenta por pagar propia.*0,00/);
  await cancelFromDetail(originalHref, "Anular");
  await expect(page.getByRole("link", { name: /Ver factura anulada FP-/ })).toHaveAttribute("href", originalHref);
  await expect(orders[0]!).toContainText(/Disponible para facturar con IVA.*121,21/);
  await expect(orders[1]!).toContainText(/Disponible para facturar con IVA.*221,19/);
  for (const [i, received] of ["3,00 un", "1,00 un"].entries()) {
    await expect(orders[i]!.locator("dl").first().locator("dd").nth(1)).toHaveText(received);
    await expect(orders[i]!.locator("dl").first().locator("dd").nth(2)).toHaveText("0,00 un");
  }
  for (const href of [originalDebt!, debtHref!]) {
    await page.goto(href);
    await expect(page.getByRole("main")).toContainText("Cancelado");
    await expect(page.getByRole("main")).toContainText(/Saldo pendiente\s*\$\s*0,00/i);
  }
  await page.goto(pilot);
  await issueBill(true);
  expect(await link(/^Abrir factura FP-/)).not.toBe(originalHref);
  const replacementDebt = await invoice.getByRole("link", { name: "Ver cuenta por pagar de la factura" }).getAttribute("href");
  expect([originalDebt, debtHref]).not.toContain(replacementDebt);
  await page.reload();
  await expect(orders[0]!.locator("dl").first().locator("dd")).toHaveText(["5,00 un", "3,00 un", "3,00 un"]);
  await expect(orders[1]!.locator("dl").first().locator("dd")).toHaveText(["4,00 un", "1,00 un", "1,00 un"]);
  for (const order of orders) await expect(order).toContainText(/Disponible para facturar con IVA.*0,00/);
  await expect(invoice).toContainText(/Saldo de la cuenta por pagar.*351,41/);
  await expect(ledger).toContainText(/Pagos 0 · Egresos 0.*0,00/);
});
