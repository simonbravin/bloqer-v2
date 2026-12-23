import { multiOrderPilotFixture } from "@bloqer/database/multi-order-pilot-fixture";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

const project = "/proyectos/a0000010-0000-4000-8000-000000000010";
const list = `${project}/facturas-proveedor`;
const fixture = multiOrderPilotFixture("alta-obra");
const codes = [`OC-${fixture.firstNumber}`, `OC-${fixture.firstNumber + 1}`] as const;

test.describe.configure({ mode: "serial", timeout: 240_000 });

test.beforeEach(async ({ page }) => {
  await page.goto(`/login?callbackUrl=${encodeURIComponent(list)}`);
  await page.getByLabel("Email", { exact: true }).fill("finance-ci@example.invalid");
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  await expect(page).toHaveURL(url => url.pathname === list, { timeout: 90_000 });
});

async function reviewOrders(page: Page, orderCodes: readonly string[]) {
  await page.getByRole("button", { name: "Nueva factura", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Nueva factura de proveedor", exact: true });
  await dialog.getByRole("button", { name: "Con OC", exact: true }).click();
  await dialog.getByLabel("Proveedor", { exact: true }).click();
  await page.getByRole("option", { name: /Proveedor Demo/i }).click();
  await dialog.getByLabel("Letra *", { exact: true }).click();
  await page.getByRole("option", { name: "Factura A", exact: true }).click();
  await dialog.getByLabel("Emisión", { exact: true }).fill("2026-12-02");
  await dialog.getByLabel("Vencimiento", { exact: true }).fill("2027-01-02");
  const orders = dialog.getByRole("group", { name: "Órdenes de compra del proveedor", exact: true });
  for (const code of orderCodes) {
    await orders.getByRole("searchbox", { name: "Buscar orden de compra", exact: true }).fill(code);
    await orders.getByRole("checkbox", { name: new RegExp(`^${code}\\b`) }).check();
  }
  await expect(orders.getByText("2 seleccionadas", { exact: true })).toBeVisible();
  const received = dialog.getByRole("group", { name: "Renglones recibidos", exact: true });
  for (const code of orderCodes) {
    await expect(received.getByRole("checkbox", { name: new RegExp(`^Incluir ${code} ·`) })).toBeChecked();
  }
  await dialog.getByRole("button", { name: "Aplicar sugerencia" }).click();
  await expect(dialog.getByLabel(`Percepción de ${orderCodes[0]}`)).toHaveValue("3,01");
  await dialog.getByLabel(`Percepción de ${orderCodes[1]}`).fill("6,01");
  await expect(dialog.getByRole("button", { name: "Confirmar reparto" })).toBeDisabled();
  await dialog.getByLabel(`Percepción de ${orderCodes[0]}`).fill("3,00");
  await dialog.getByRole("button", { name: "Confirmar reparto" }).click();
  return dialog;
}

test("Finanzas guarda en la obra una factura con renglones de dos OC", async ({ page }) => {
  const dialog = await reviewOrders(page, codes);
  await dialog.getByRole("button", { name: "Guardar borrador", exact: true }).click();
  const heading = page.getByRole("heading", { level: 1, name: /^FP-/ });
  await expect(heading).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("link", { name: "Editar reparto", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ver C×P", exact: true })).toHaveCount(0);
});

test("Finanzas reabre el reparto de la misma factura y emite una sola cuenta por pagar", async ({ page }) => {
  await page.goto(`${project}/ordenes-compra/${fixture.orderIds[0]}`);
  const reference = page.getByRole("link", { name: /^FP-\d+$/ });
  await expect(reference).toHaveCount(1, { timeout: 60_000 });
  const invoiceCode = await reference.innerText();
  await reference.click();
  await expect(page.getByRole("heading", { level: 1, name: invoiceCode })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("link", { name: "Editar reparto", exact: true }).click();
  await expect(page.getByLabel(`Percepción de ${codes[0]}`)).toHaveValue("3,00", { timeout: 60_000 });
  await expect(page.getByLabel(`Percepción de ${codes[1]}`)).toHaveValue("6,01");
  await page.getByRole("button", { name: "Guardar reparto" }).click();
  await expect(page.getByRole("heading", { level: 1, name: invoiceCode })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("link", { name: "Ver C×P", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Emitir factura", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Emitir factura", exact: true }).click();
  await expect(page.getByText(/Saldo pendiente:/)).toContainText("351,41");
  const links = page.getByRole("link", { name: "Ver C×P", exact: true });
  await expect(links.first()).toBeVisible();
  const debts = new Set(await links.evaluateAll(nodes => nodes.map(node => node.getAttribute("href"))));
  expect(debts.size).toBe(1);
  await links.first().click();
  await expect(page).toHaveURL(/\/cuentas-por-pagar\/[a-f0-9-]+$/, { timeout: 60_000 });
  await expect(page.getByRole("main")).toContainText("351,41");
});

test("Finanzas emite y paga una factura de dos OC desde Nueva factura", async ({ page }, info) => {
  const immediate = multiOrderPilotFixture("pago-inmediato");
  const dialog = await reviewOrders(page, [`OC-${immediate.firstNumber}`, `OC-${immediate.firstNumber + 1}`]);
  await dialog.getByLabel("Emitir y pagar ahora", { exact: false }).check();
  await dialog.getByLabel("Cuenta de pago").click();
  await page.getByRole("option", { name: /pago-inmediato/ }).click();
  await dialog.getByLabel("Fecha de pago").fill("2026-12-03");
  await dialog.getByRole("button", { name: "Emitir y pagar", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: /^FP-/ })).toBeVisible({ timeout: 60_000 });
  const debts = page.getByRole("link", { name: "Ver C×P", exact: true });
  await expect(debts.first()).toBeVisible();
  expect(new Set(await debts.evaluateAll(nodes => nodes.map(node => node.getAttribute("href")))).size).toBe(1);
  await debts.first().click();
  await expect(page).toHaveURL(/\/cuentas-por-pagar\/[a-f0-9-]+$/, { timeout: 60_000 });
  await expect(page.getByText("Saldo pendiente", { exact: true }).locator("..")).toContainText("0,00");
  const payments = info.project.name === "desktop"
    ? page.getByRole("row").filter({ hasText: "351,41" })
    : page.getByTestId("payables-field-payment-card");
  await expect(payments).toHaveCount(1);
  await expect(payments).toContainText("351,41");
  await expect(payments).toContainText("pago-inmediato");
});
