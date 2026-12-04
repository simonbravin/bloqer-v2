import { multiOrderPilotFixture } from "@bloqer/database/multi-order-pilot-fixture";
import { expect, test } from "./fixtures";
import { isMultiOrderInvoiceDemoEnabled } from "../../app/(app)/ayuda/demo-factura-dos-ordenes/demo-environment";

const route = "/ayuda/demo-factura-dos-ordenes";

test("multi-order simulation requires an explicit local development or test environment", () => {
  for (const env of [{}, { APP_ENV: "production" }, { APP_ENV: "preview" },
    { APP_ENV: "test", VERCEL: "1" }, { APP_ENV: "test", VERCEL_ENV: "production" },
    { APP_ENV: "development", VERCEL_ENV: "preview" }]) {
    expect(isMultiOrderInvoiceDemoEnabled(env)).toBe(false);
  }
  expect(isMultiOrderInvoiceDemoEnabled({ APP_ENV: "test" })).toBe(true);
  expect(isMultiOrderInvoiceDemoEnabled({ APP_ENV: "development" })).toBe(true);
});

test("a single demo invoice reconciles two partial deliveries and confirms only an exact allocation", async ({ page }, testInfo) => {
  await page.goto(route);
  await expect(page).toHaveURL(/\/login(?:[?/]|$)/);
  await page.getByLabel("Email", { exact: true }).fill(process.env.E2E_USER_EMAIL!);
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login(?:[?/]|$)/, { timeout: 30_000 });
  await page.goto("/ayuda/factura-desde-oc");
  const main = page.getByRole("main");
  await main.getByRole("link", { name: "Probar una factura para dos órdenes", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${route}$`));
  await expect(page.getByRole("heading", { name: "Una factura para dos órdenes" })).toBeVisible();

  const caseRoute = `${route}?caso=${testInfo.project.name}`;
  const { firstNumber } = multiOrderPilotFixture(testInfo.project.name);
  const firstCode = `OC-${firstNumber}`;
  const secondCode = `OC-${firstNumber + 1}`;
  await page.goto(caseRoute);
  const deliveries = page.getByRole("region", { name: "Órdenes y recepciones parciales" });
  const a = deliveries.getByRole("group", { name: firstCode, exact: true });
  const b = deliveries.getByRole("group", { name: secondCode, exact: true });
  await expect(a.locator("dl").first().locator("dd")).toHaveText(["5,00 un", "3,00 un", "0,00 un"]);
  await expect(b.locator("dl").first().locator("dd")).toHaveText(["4,00 un", "1,00 un", "0,00 un"]);
  await expect(a).toContainText("100,17");
  await expect(a).toContainText("21,04");
  await expect(b).toContainText("200,17");
  await expect(b).toContainText("21,02");
  const invoice = page.getByRole("region", { name: "Factura y cuenta por pagar" });
  for (const value of ["300,34", "42,06", "9,01", "351,41", "0,00"]) {
    await expect(invoice).toContainText(value);
  }
  await expect(page.getByText("Pago registrado", { exact: true })).toHaveCount(1);

  const form = page.getByRole("region", { name: "Reparto de la percepción" });
  const first = form.getByLabel(`Percepción para ${firstCode}`);
  const second = form.getByLabel(`Percepción para ${secondCode}`);
  const confirm = form.getByRole("button", { name: "Confirmar reparto" });
  const status = form.getByRole("status");
  await expect(first).toHaveValue("");
  await form.getByRole("button", { name: "Aplicar sugerencia" }).click();
  await expect(first).toHaveValue("3,01");
  await expect(second).toHaveValue("6,00");
  await expect(status).toContainText("pendiente de confirmación");
  await confirm.click();
  await expect(status).toContainText("Reparto confirmado");
  await expect(status).toContainText("124,22");
  await expect(status).toContainText("227,19");

  await second.fill("6,01");
  await expect(status).toContainText("pendiente de confirmación");
  await confirm.click();
  await expect(status).toContainText("La suma por OC debe coincidir");
  await expect(status).toContainText(/Diferencia.*-.*0,01/);
  await expect(status).not.toContainText("Reparto confirmado");

  await first.fill("3,00");
  await confirm.click();
  await expect(status).toContainText("Reparto confirmado");
  await expect(status).toContainText("124,21");
  await expect(status).toContainText("227,20");
  const ledger = page.getByRole("main").getByTestId("pilot-ledger").filter({ visible: true });
  const invoiceLabel = invoice.getByTestId("pilot-invoice");
  await form.getByRole("button", { name: "Guardar borrador" }).click();
  await expect(invoiceLabel).toContainText("Borrador guardado");
  const id = await invoiceLabel.getAttribute("data-id");
  expect(id).toMatch(/^[a-f0-9-]{36}$/);
  await expect(ledger).toContainText("Cuentas por pagar 0 · Pagos 0 · Egresos 0");
  await page.goto("/ayuda");
  await page.goto(caseRoute);
  await expect(invoiceLabel).toHaveAttribute("data-id", id!);
  await expect(first).toHaveValue("3,00");
  await expect(second).toHaveValue("6,01");
  await expect(a).toContainText(/Reservado en borrador.*121,21/);
  await expect(b).toContainText(/Reservado en borrador.*221,19/);
  await form.getByRole("button", { name: "Emitir factura" }).click();
  await expect(invoiceLabel).toContainText("Emitida");
  await expect(invoice).toContainText(/Saldo de la cuenta por pagar.*351,41/);
  await expect(ledger).toContainText("Cuentas por pagar 1 · Pagos 0 · Egresos 0");
  await expect(a.locator("dl").first().locator("dd")).toHaveText(["5,00 un", "3,00 un", "3,00 un"]);
  await expect(b.locator("dl").first().locator("dd")).toHaveText(["4,00 un", "1,00 un", "1,00 un"]);
  await form.getByRole("button", { name: "Registrar pago de $150,00", exact: true }).click();
  await expect(ledger).toContainText("Cuentas por pagar 1 · Pagos 1 · Egresos 1");
  await page.reload();
  await expect(invoiceLabel).toHaveAttribute("data-id", id!);
  await expect(invoice).toContainText(/Pago registrado.*150,00/);
  await expect(invoice).toContainText(/Saldo de la cuenta por pagar.*201,41/);
  await expect(ledger).toContainText(/Total egresado.*150,00/);
  await expect(a).toContainText(/Facturación emitida con IVA.*121,21/);
  await expect(b).toContainText(/Facturación emitida con IVA.*221,19/);
  await expect(first).toHaveValue("3,00");
  await expect(second).toHaveValue("6,01");
  await expect(form.getByRole("button", { name: "Registrar pago de $150,00" })).toHaveCount(0);
  const credit = page.getByRole("region", { name: "Nota de crédito parcial" });
  const quantity = credit.getByLabel("Cantidad a acreditar"), perception = credit.getByLabel("Percepción a acreditar");
  await quantity.fill("1"); await perception.fill("3,01");
  const saveCredit = credit.getByRole("button", { name: "Guardar borrador de NC" });
  await saveCredit.click();
  await expect(credit.getByRole("alert")).toContainText("supera el importe disponible");
  await perception.fill("1,00");
  await saveCredit.click();
  await expect(credit.getByRole("status")).toContainText("Borrador guardado");
  await expect(credit.getByRole("status")).toContainText("41,40");
  await page.goto("/ayuda");
  await page.goto(caseRoute);
  await expect(invoiceLabel).toHaveAttribute("data-id", id!);
  await expect(perception).toHaveValue("1,00");
  await expect(quantity).toHaveValue("1");
  await expect(invoice).toContainText(/Saldo de la cuenta por pagar.*201,41/);
  await credit.getByRole("button", { name: "Emitir nota de crédito" }).click();
  await expect(credit.getByRole("status")).toContainText("Emitida");
  await page.reload();
  await expect(credit.getByRole("status")).toContainText(/Total de la nota.*41,40/);
  await expect(invoice).toContainText(/Saldo de la cuenta por pagar.*160,01/);
  await expect(invoice).toContainText(/Pago registrado.*150,00/);
  await expect(a).toContainText(/Crédito aplicado a esta OC.*41,40/);
  await expect(b).toContainText(/Crédito aplicado a esta OC.*0,00/);
  await expect(a.locator("dl").first().locator("dd")).toHaveText(["5,00 un", "3,00 un", "3,00 un"]);
  await expect(b.locator("dl").first().locator("dd")).toHaveText(["4,00 un", "1,00 un", "1,00 un"]);
  await expect(ledger).toContainText("Cuentas por pagar 1 · Pagos 1 · Egresos 1");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  const debit = page.getByRole("region", { name: "Nota de débito por diferencia de precio" });
  const difference = debit.getByLabel("Diferencia neta por unidad");
  const debitStatus = debit.getByRole("status");
  const parentAccount = invoice.getByRole("link", { name: "Ver cuenta por pagar de la factura" });
  const debitAccount = debit.getByRole("link", { name: "Ver cuenta por pagar de la nota" });
  const parentHref = await parentAccount.getAttribute("href");
  const parentCode = (await invoiceLabel.innerText()).match(/FP-\d+/)![0];
  await expect(debit).toContainText(secondCode);
  await difference.fill("10,00");
  await difference.press("Tab");
  await debit.getByRole("button", { name: "Guardar borrador de ND" }).click();
  await expect(debitStatus).toContainText("Borrador guardado");
  await expect(debitStatus).toContainText(/Total de la nota.*11,05/);
  const debitCode = (await debitStatus.innerText()).match(/ND-\d+/)![0];
  await page.goto("/ayuda");
  await page.goto(caseRoute);
  await expect(debitStatus).toContainText(debitCode);
  await expect(debitStatus).toContainText(/Neto.*10,00.*IVA.*1,05/);
  await expect(debitAccount).toHaveCount(0);
  await expect(invoice).toContainText(/Saldo de la cuenta por pagar.*160,01/);
  await debit.getByRole("button", { name: "Emitir nota de débito" }).click();
  await expect(debitStatus).toContainText("Emitida");
  await page.reload();
  await expect(debitStatus).toContainText(/Saldo de la cuenta por pagar propia.*11,05/);
  await expect(parentAccount).toHaveAttribute("href", parentHref!);
  const debitHref = await debitAccount.getAttribute("href");
  expect(debitHref).toBeTruthy();
  expect(debitHref).not.toBe(parentHref);
  await expect(invoice).toContainText(/Saldo de la cuenta por pagar.*160,01/);
  await expect(ledger).toContainText("Cuentas por pagar 1 · Pagos 1 · Egresos 1");
  await expect(ledger).toContainText(/Total egresado.*150,00/);
  await expect(a.locator("dl").first().locator("dd")).toHaveText(["5,00 un", "3,00 un", "3,00 un"]);
  await expect(b.locator("dl").first().locator("dd")).toHaveText(["4,00 un", "1,00 un", "1,00 un"]);
  for (const [account, code, balance] of [[debitAccount, debitCode, "11,05"], [parentAccount, parentCode, "160,01"]] as const) {
    await account.click();
    await expect(page.getByRole("main")).toContainText(code);
    await expect(page.getByRole("main")).toContainText(balance);
    await page.goto(caseRoute);
  }
  const creditCode = (await credit.getByRole("status").innerText()).match(/NC-\d+/)![0];
  for (const [order, hasCredit] of [[a, true], [b, false]] as const) {
    const orderLink = order.getByRole("link", { name: /Ver OC-/ });
    await expect(orderLink).toBeVisible();
    await orderLink.click();
    await expect(page.getByText("Facturas vinculadas", { exact: true }).first()).toBeVisible();
    await expect(page.locator(`a[href$="/${id}"]`).first()).toBeVisible();
    const linkedCredit = page.getByRole("link", { name: creditCode, exact: true });
    const linkedDebit = page.getByRole("link", { name: debitCode, exact: true });
    if (hasCredit) {
      await expect(linkedCredit.first()).toBeVisible();
      await expect(linkedDebit).toHaveCount(0);
    } else {
      await expect(linkedCredit).toHaveCount(0);
      await expect(linkedDebit.first()).toBeVisible();
    }
    await page.goto(caseRoute);
  }
});
