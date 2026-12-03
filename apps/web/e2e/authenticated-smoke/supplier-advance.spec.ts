import { multiOrderPilotFixture } from "@bloqer/database/multi-order-pilot-fixture";
import { expect, test } from "./fixtures";

const project = "/proyectos/a0000010-0000-4000-8000-000000000010";
const advances = `${project}/anticipos-proveedor`;
const fixture = multiOrderPilotFixture("anticipo-ui");
const order = `OC-${fixture.firstNumber}`;

test("Finanzas anticipa a una OC, emite su factura y recupera el saldo en la cuenta de origen", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Un circuito financiero persistente por ejecución.");
  test.setTimeout(300_000);
  await page.goto(`/login?callbackUrl=${encodeURIComponent(advances)}`);
  await page.getByLabel("Email", { exact: true }).fill("finance-ci@example.invalid");
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
  await page.getByRole("button", { name: "Iniciar sesión" }).click();
  await expect(page.getByRole("heading", { name: "Anticipos a proveedores", exact: true })).toBeVisible({ timeout: 90_000 });
  const advance = page.getByRole("article").filter({ has: page.getByRole("heading", { name: new RegExp(order) }) });
  if (await advance.count() === 0) {
    await page.getByLabel("Orden de compra").selectOption(fixture.orderIds[0]);
    await expect(page.getByLabel("Importe (ARS)")).toBeVisible();
    await page.getByLabel("Cuenta de origen").selectOption(fixture.accountId);
    await page.getByLabel("Importe (ARS)").fill("150,01");
    await page.getByRole("button", { name: "Registrar anticipo" }).click();
    await expect(advance).toContainText("Disponible ARS 150,01");
  }
  if (await advance.getByRole("link", { name: /^FP-/ }).count() === 0) {
    await page.goto(`${project}/ordenes-compra/${fixture.orderIds[0]}`);
    const draft = page.getByRole("link", { name: "Completar factura", exact: true });
    if (await draft.count()) await draft.first().click();
    else await page.getByRole("button", { name: "Registrar factura", exact: true }).first().click();
    await page.getByRole("link", { name: "Editar", exact: true }).click();
    await page.locator("#invoiceLetter").click();
    await page.getByRole("option", { name: "Factura A", exact: true }).click();
    await page.getByRole("button", { name: "Guardar cambios", exact: true }).click();
    await page.getByRole("button", { name: "Emitir factura", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Emitir factura", exact: true }).click();
    await expect(page.getByRole("link", { name: "Ver C×P", exact: true }).first()).toBeVisible({ timeout: 60_000 });
    await page.goto(advances);
    await expect(advance).toContainText("Disponible ARS 28,80");
  }
  if (await advance.getByText("Devolver saldo", { exact: true }).count()) {
    await advance.getByText("Devolver saldo", { exact: true }).click();
    await advance.getByLabel("Referencia de la devolución").fill("Devolución bancaria de prueba Q-063");
    await advance.getByRole("button", { name: "Registrar devolución", exact: true }).click();
  }
  await expect(advance).toContainText("Disponible ARS 0,00");
  await expect(advance).toContainText("Aplicado 121,21 · Devuelto 28,80");
  await page.getByRole("link", { name: "Estado de cuenta por proveedor", exact: true }).click();
  await expect(advance).toContainText("Disponible ARS 0,00");
  await expect(advance.getByRole("link", { name: /^FP-/ })).toHaveCount(1);
});
