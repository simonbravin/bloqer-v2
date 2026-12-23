import { randomUUID } from "node:crypto";
import { expect as playwrightExpect, test as baseTest, type Page } from "@playwright/test";
import { AI_ADV } from "../../../packages/services/src/ai/fixtures/adversarial-ids";

const expect = playwrightExpect.configure({ timeout: 35_000 });
const base = new URL(process.env.E2E_BASE_URL || "http://127.0.0.1:3000");
const first = "/proyectos/" + AI_ADV.tenantA.projectA1Id;
const operatorEmail = AI_ADV.emails.viewerA;
const projectNav = (page: Page) => page.getByRole("navigation", { name: "Navegación del proyecto" });
const companyNav = (page: Page) => page.getByRole("navigation", { name: "Navegación de empresa" });

type TaskRole = "SITE_FOREMAN" | "WAREHOUSE" | "PROJECT_FINANCE" | "TREASURER" | "VIEWER" | "PROCUREMENT";
type RoleSession = (role: TaskRole, scope: "project" | "company") => Promise<Page>;

async function login(page: Page, email: string) {
  await page.goto(new URL("/login", base).href);
  await page.locator("#login-email").fill(email);
  await page.locator("#login-password").fill(process.env.BLOQER_AI_E2E_PASSWORD!.trim());
  await page.getByRole("button", { name: /iniciar sesión/i }).click();
  await expect(page).toHaveURL((url) => url.origin === base.origin && url.pathname === "/dashboard");
}

const roleForm = (page: Page) => page.locator("form:visible").filter({
  has: page.getByRole("button", { name: "Guardar roles", exact: true }),
});
const roleBoxes = (page: Page) => roleForm(page).locator('input[type="checkbox"][name^="role_"]');

function checkedRoles(page: Page) {
  return roleBoxes(page).evaluateAll((nodes) => nodes.flatMap((node) =>
    node instanceof HTMLInputElement && node.checked ? [node.name] : [],
  ).sort());
}

async function saveRoles(admin: Page, memberUrl: URL, roles: string[]) {
  await admin.goto(memberUrl.href);
  await expect(admin.getByRole("main").getByText(operatorEmail, { exact: true })).toBeVisible();
  const form = roleForm(admin);
  await expect(roleBoxes(admin)).toHaveCount(12);
  await expect(form.locator('input[name="membershipId"]')).toHaveValue(memberUrl.pathname.split("/").at(-1)!);
  const selected = await checkedRoles(admin);
  const desired = [...roles].sort();
  if (selected.length === desired.length && selected.every((name, i) => name === desired[i])) return;
  for (const name of new Set([...desired, ...selected])) {
    if (selected.includes(name) !== desired.includes(name)) {
      await form.locator(`input[name="${name}"]`).setChecked(desired.includes(name));
    }
  }
  await form.getByRole("button", { name: "Guardar roles", exact: true }).click();
  await expect(admin).toHaveURL((url) => url.pathname === memberUrl.pathname && url.searchParams.get("ok") === "1");
  await admin.goto(memberUrl.href);
  await expect(roleBoxes(admin)).toHaveCount(12);
  await expect.poll(() => checkedRoles(admin)).toEqual(desired);
}

const test = baseTest.extend<{ openRoleSession: RoleSession }>({
  openRoleSession: async ({ browser, page }, runTasks, info) => {
    const admin = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    try {
      await login(admin, AI_ADV.emails.ownerA);
      await admin.goto(new URL("/configuracion/equipo?view=table", base).href);
      const member = admin.getByRole("row").filter({ has: admin.getByText(operatorEmail, { exact: true }) });
      await member.getByRole("link", { name: "Detalle" }).click();
      await expect(admin.getByRole("main").getByText(operatorEmail, { exact: true })).toBeVisible();
      await expect(admin.getByRole("checkbox", { name: /AIA-A1/ })).toBeChecked();
      const memberUrl = new URL(admin.url());
      expect(memberUrl.origin).toBe(base.origin);
      expect(memberUrl.pathname).toMatch(/^\/configuracion\/equipo\/[\da-f-]+$/i);
      memberUrl.search = "";
      await expect(roleBoxes(admin)).toHaveCount(12);
      const original = await checkedRoles(admin);
      expect(original.length).toBeGreaterThan(0);
      await info.attach("roles-iniciales", { body: JSON.stringify(original), contentType: "application/json" });

      let requested = false;
      try {
        await runTasks(async (role, scope) => {
          requested = true;
          await saveRoles(admin, memberUrl, ["role_" + role]);
          await login(page, operatorEmail);
          if (scope === "company") return page;
          await companyNav(page).getByRole("link", { name: "Proyectos", exact: true }).click();
          await page.getByRole("main").getByRole("link", { name: /AIA-A1/ }).click();
          await expect(page).toHaveURL((url) => url.origin === base.origin && url.pathname === first);
          return page;
        });
      } finally {
        if (requested) {
          await saveRoles(admin, memberUrl, original);
          await info.attach("roles-restaurados", {
            body: JSON.stringify(await checkedRoles(admin)),
            contentType: "application/json",
          });
        }
      }
    } finally {
      await admin.close();
    }
  },
});

test.use({
  channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
  viewport: { width: 1440, height: 900 },
  actionTimeout: 45_000,
  navigationTimeout: 70_000,
  screenshot: "only-on-failure",
});
test.skip(process.env.BLOQER_NAV_E2E !== "1" || !process.env.E2E_BASE_URL || base.hostname !== "127.0.0.1",
  "Requires the explicitly selected disposable D-111 app on loopback");
test.setTimeout(240_000);

test.describe("P4 · Avisos de pago para Compras", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("la campana abre el detalle sin obra y conserva el enlace permitido a la factura de obra", async ({ openRoleSession }, info) => {
    const { prepareWorkspaceNavigationPaymentNotices } = await import("../../../packages/services/src/testing/workspace-navigation-fixture");
    const page = await openRoleSession("PROCUREMENT", "company");
    const notices = await prepareWorkspaceNavigationPaymentNotices();
    try {
      await page.locator('header button[aria-label^="Notificaciones"]').tap();
      const preview = page.getByRole("menuitem").filter({ hasText: notices.office.title });
      await expect(preview).toContainText("Ver aviso completo");
      await preview.tap();
      const anchor = `#aviso-${notices.office.id}`;
      await expect(page).toHaveURL(url => url.pathname === "/notificaciones" && url.hash === anchor);
      const office = page.locator(anchor);
      await expect(office).toBeInViewport();
      await expect(office).toContainText("Pago de 1.200,00 ARS a Ferretería de prueba");
      await expect(office).toContainText("Total del comprobante 4.300,00 ARS · Sin obra");
      await expect(office).toContainText("Martillo · Cant. 2 un · 3.000,00 ARS");
      await expect(office).toContainText("Clavos · Cant. 5 kg · 1.300,00 ARS");
      await expect(office.getByRole("link")).toHaveCount(0);
      await expect(office.getByRole("button", { name: "Marcar como no leída" })).toBeVisible();
      await expect(page.locator(`#aviso-${notices.worksite.id}`).getByRole("link")).toHaveAttribute("href", notices.actionUrl);
      expect(await office.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
      await page.screenshot({ path: info.outputPath("aviso-de-pago-compras-390.png") });
      await page.goto("/finanzas/cuentas-por-pagar");
      await expect(page).toHaveURL(url => url.pathname === "/dashboard");
      await expect(page.getByTestId("payables-field-view")).toHaveCount(0);
    } finally {
      await notices.remove();
    }
  });
});

test("el capataz guarda un parte en borrador y abre las consultas de su obra", async ({ openRoleSession }, info) => {
  const page = await openRoleSession("SITE_FOREMAN", "project");
  const nav = projectNav(page);
  await nav.getByRole("link", { name: "Libro de obra" }).click();
  await page.getByRole("main").getByRole("button", { name: /nuevo parte/i }).click();
  const form = page.getByRole("dialog", { name: "Nuevo parte de obra" });
  const title = "Parte de navegación " + randomUUID();
  const notes = "Se revisó el frente de trabajo en la obra de ensayo.";
  await form.getByLabel("Título", { exact: true }).fill(title);
  await form.getByRole("textbox", { name: "Notas generales", exact: true }).fill(notes);
  await expect(form.getByLabel(/Fecha/).first()).toBeVisible();
  await form.getByRole("button", { name: "Crear parte", exact: true }).click();
  await expect(page).toHaveURL(
    (url) => url.pathname.startsWith(first + "/libro-obra/") && /\/[\da-f-]{36}$/i.test(url.pathname),
    { timeout: 90_000 },
  );
  await page.reload();
  const main = page.getByRole("main");
  await expect(main.getByText(title, { exact: true })).toBeVisible();
  await expect(main.getByText(notes, { exact: true })).toBeVisible();
  await expect(main.getByText("Borrador", { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("capataz-parte-guardado.png") });
  await nav.getByRole("link", { name: "Seguimiento técnico" }).click();
  const technical = page.getByRole("navigation", { name: "Vistas de Seguimiento técnico" });
  await technical.getByRole("link", { name: "Consultas técnicas" }).click();
  await expect(technical.locator('[aria-current="page"]')).toHaveText("Consultas técnicas");
  await expect(technical.getByRole("link", { name: "Órdenes de cambio" })).toHaveCount(0);
});

test("Depósito consulta la OC, sigue sus recepciones y registra un consumo de la obra", async ({ openRoleSession }, info) => {
  const { prepareWorkspaceNavigationStock } = await import("../../../packages/services/src/testing/workspace-navigation-fixture");
  const { product, warehouseName } = await prepareWorkspaceNavigationStock();
  const page = await openRoleSession("WAREHOUSE", "project");
  const nav = projectNav(page);
  const main = page.getByRole("main");
  await nav.getByRole("link", { name: "Compras", exact: true }).click();
  const buying = page.getByRole("navigation", { name: "Vistas de Compras" });
  await buying.getByRole("link", { name: "Órdenes de compra" }).click();
  const order = first + "/ordenes-compra/" + AI_ADV.tenantA.poId;
  await main.locator(`a[href="${order}"]:visible`).first().click();
  await expect(page).toHaveURL((url) => url.pathname === order);
  await main.getByRole("link", { name: "Ver todas las recepciones" }).click();
  await expect(buying.locator('[aria-current="page"]')).toHaveText("Recepciones");
  await expect(main.getByRole("heading", { name: "Recepciones", exact: true })).toBeVisible();
  await nav.getByRole("link", { name: "Inventario y consumos" }).click();
  const inventory = page.getByRole("navigation", { name: "Vistas de Inventario y consumos" });
  await inventory.getByRole("link", { name: "Consumos", exact: true }).click();
  await expect(main.getByRole("heading", { name: "Consumos del proyecto", exact: true })).toBeVisible();
  const consumed = main.getByRole("row")
    .filter({ has: page.getByRole("cell", { name: warehouseName, exact: true }) })
    .filter({ has: page.getByRole("cell", { name: "Salida", exact: true }) })
    .filter({ has: page.getByRole("cell", { name: "Confirmado", exact: true }) })
    .filter({ hasText: product.name });
  const previousCount = await consumed.count();
  await main.getByRole("button", { name: "Registrar consumo", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Registrar consumo", exact: true });
  await dialog.getByLabel("Producto", { exact: true }).click();
  await page.getByRole("option", { name: "[" + product.sku + "] " + product.name, exact: true }).click();
  await dialog.getByLabel("Depósito", { exact: true }).click();
  await page.getByRole("option", { name: warehouseName, exact: true }).click();
  await dialog.getByLabel(/Cantidad/).fill("1");
  await dialog.getByLabel("Notas", { exact: true }).fill("Consumo de navegación " + randomUUID());
  await dialog.getByRole("button", { name: "Registrar consumo", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await page.reload();
  await expect(consumed).toHaveCount(previousCount + 1);
  const movement = consumed.first();
  await expect(movement.getByRole("cell", { name: "1,00 " + product.unit, exact: true })).toBeVisible();
  await expect(movement.getByRole("cell", { name: "Salida", exact: true })).toBeVisible();
  await expect(movement.getByRole("cell", { name: "Confirmado", exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("deposito-consumo-confirmado.png") });
});

test("Finanzas de obra consulta la deuda del proveedor sin acceso al pago de tesorería", async ({ openRoleSession }, info) => {
  const page = await openRoleSession("PROJECT_FINANCE", "project");
  await projectNav(page).getByRole("link", { name: "Finanzas de obra" }).click();
  await page.getByRole("navigation", { name: "Secciones de Finanzas de obra" })
    .getByRole("link", { name: "Proveedores" }).click();
  const suppliers = page.getByRole("navigation", { name: "Vistas de Proveedores" });
  await suppliers.getByRole("link", { name: "Cuentas por pagar" }).click();
  await expect(suppliers.locator('[aria-current="page"]')).toHaveText("Cuentas por pagar");
  const payable = first + "/cuentas-por-pagar/" + AI_ADV.tenantA.payableId;
  const main = page.getByRole("main");
  await main.locator(`a[href="${payable}"]:visible`).first().click();
  await expect(page).toHaveURL((url) => url.pathname === payable);
  await expect(main.getByRole("heading", { name: "Cuenta por pagar", exact: true })).toBeVisible();
  const amount = main.getByText("Saldo pendiente", { exact: true }).locator("..");
  const expectedBalance = new Intl.NumberFormat("es-AR").format(AI_ADV.amounts.a1Payable);
  await expect(amount).toContainText(expectedBalance);
  await expect(main.getByText(/El pago lo registra finanzas o tesorería/)).toBeVisible();
  await expect(main.getByRole("link", { name: "Registrar pago" })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("finanzas-obra-deuda.png") });
  await page.getByRole("navigation", { name: "Secciones de Finanzas de obra" }).getByRole("link", { name: "Clientes" }).click();
  await page.getByRole("navigation", { name: "Vistas de Clientes" }).getByRole("link", { name: "Facturas emitidas" }).click();
  await expect(main.getByRole("heading", { name: "Facturas emitidas" })).toBeVisible();
});

test("Tesorería consulta las facturas de proveedor de la obra con las compras restringidas", async ({ openRoleSession }) => {
  const page = await openRoleSession("TREASURER", "project");
  await projectNav(page).getByRole("link", { name: "Finanzas de obra" }).click();
  await page.getByRole("navigation", { name: "Secciones de Finanzas de obra" }).getByRole("link", { name: "Proveedores" }).click();
  await page.getByRole("navigation", { name: "Vistas de Proveedores" }).getByRole("link", { name: "Facturas de proveedor" }).click();
  await expect(page.getByRole("main").getByRole("heading", { name: "Facturas proveedor", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Inicio de empresa" }).click();
  await companyNav(page).getByRole("link", { name: "Reportes", exact: true }).click();
  await expect(page.getByRole("main").locator('a[href="/reportes/compras-multi-obra"]')).toHaveCount(0);
});

test("Solo lectura consulta Cuentas por cobrar de la empresa y tiene Tesorería restringida", async ({ openRoleSession }, info) => {
  const page = await openRoleSession("VIEWER", "company");
  const nav = companyNav(page);
  const main = page.getByRole("main");
  await expect(nav.getByRole("link", { name: "Tesorería", exact: true })).toHaveCount(0);
  await nav.getByRole("link", { name: "Finanzas", exact: true }).click();
  await page.getByRole("navigation", { name: "Navegación de finanzas" })
    .getByRole("link", { name: "Cuentas por cobrar", exact: true }).click();
  await expect(main.getByRole("heading", { name: "Cuentas por cobrar", exact: true })).toBeVisible();
  await main.getByRole("button", { name: "Tabla", exact: true }).click();
  const receivable = first + "/cuentas-por-cobrar/" + AI_ADV.tenantA.receivableId;
  const row = main.getByRole("row").filter({ has: page.locator(`a[href="${receivable}"]`) });
  await expect(row).toContainText("AIA-A1");
  await expect(row).toContainText("90.000,00 ARS");
  await expect(main.getByRole("link", { name: "Cobrar", exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("solo-lectura-cuentas-por-cobrar.png") });
  for (const path of ["/tesoreria", "/tesoreria/cuentas"]) {
    await page.goto(new URL(path, base).href);
    await expect(page).toHaveURL((url) => url.origin === base.origin && url.pathname === "/dashboard");
    await expect(nav.getByRole("link", { name: "Tesorería", exact: true })).toHaveCount(0);
  }
});
