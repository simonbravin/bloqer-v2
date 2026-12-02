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

test("a single demo invoice reconciles two partial deliveries and confirms only an exact allocation", async ({ page }) => {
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

  const deliveries = page.getByRole("region", { name: "Órdenes y recepciones parciales" });
  const a = deliveries.getByRole("group", { name: "OC-DEMO-A" });
  const b = deliveries.getByRole("group", { name: "OC-DEMO-B" });
  await expect(a.locator("dl").first().locator("dd")).toHaveText(["5,00 un", "3,00 un", "3,00 un"]);
  await expect(b.locator("dl").first().locator("dd")).toHaveText(["4,00 un", "1,00 un", "1,00 un"]);
  await expect(a).toContainText("100,17");
  await expect(a).toContainText("21,04");
  await expect(b).toContainText("200,17");
  await expect(b).toContainText("21,02");
  const invoice = page.getByRole("region", { name: "Factura y cuenta por pagar" });
  for (const value of ["300,34", "42,06", "9,01", "351,41", "150,00", "201,41"]) {
    await expect(invoice).toContainText(value);
  }
  await expect(page.getByText("Pago parcial único", { exact: true })).toHaveCount(1);

  const form = page.getByRole("region", { name: "Reparto de la percepción" });
  const first = form.getByLabel("Percepción para OC-DEMO-A");
  const second = form.getByLabel("Percepción para OC-DEMO-B");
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
  await expect(invoice).toContainText("201,41");
  await first.fill("3,01");
  await first.fill("3,00");
  await expect(status).toContainText("pendiente de confirmación");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);

  await page.reload();
  await expect(first).toHaveValue("");
  await expect(second).toHaveValue("");
  await expect(status).toContainText("pendiente de confirmación");
});
