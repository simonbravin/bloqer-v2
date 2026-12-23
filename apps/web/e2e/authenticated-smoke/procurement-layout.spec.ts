import { expect, test, type Page, type TestInfo } from "@playwright/test";

// The maintained documentation dataset is installed only in disposable CI Postgres.
const project = "/proyectos/a0000010-0000-4000-8000-000000000010";
const order = `${project}/ordenes-compra/a0000020-0000-4000-8000-000000000020`;
const request = `${project}/solicitudes-compra/a00000e3-0000-4000-8000-0000000000e3`;

async function captureLayout(page: Page, testInfo: TestInfo, name: string) {
  await page.evaluate(() => document.fonts.ready);
  const layout = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
  }));
  expect(layout.document, `${name}: page must not scroll horizontally`).toBeLessThanOrEqual(layout.viewport + 1);
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("theme", "light"));
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(process.env.E2E_USER_EMAIL!);
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 30_000 });
});

test("procurement pages contain their tables, totals and touch controls at every viewport", async ({ page }, testInfo) => {
  const routes = [
    ["hub", `${project}/compras`],
    ["requests", `${project}/solicitudes-compra`],
    ["orders", `${project}/ordenes-compra`],
    ["receipts", `${project}/recepciones`],
    ["request-detail-and-quote", request],
    ["order-detail", order],
    ["new-receipt", `${order}/recepciones/nueva`],
  ] as const;
  for (const [name, path] of routes) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).not.toHaveText(/no encontrad|error|iniciar sesión/i);
    await captureLayout(page, testInfo, name);
    if ((name === "requests" || name === "orders") && testInfo.project.name === "phone") {
      const buttons = page.getByRole("group", { name: /^Filtrar/ }).getByRole("button");
      expect(await buttons.count()).toBeGreaterThan(0);
      for (const button of await buttons.all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    if (name === "order-detail" && testInfo.project.name !== "phone") {
      const first = page.getByRole("table", { name: "Líneas de la orden de compra" }).locator("tbody tr").first().locator("td").first();
      await expect(first).toHaveCSS("position", "sticky");
    }
  }
});

test("purchasing can open the historical purchase procedure from a submitted request", async ({ page }) => {
  await page.goto(request);
  const title = "Oferta vencida, compra ya pagada o unidad incorrecta";
  const main = page.locator("#main-content");
  await main.locator("summary").filter({ hasText: title }).click();
  await main.getByRole("link", { name: "Consultar el procedimiento de Compras" }).click();
  await expect(main.getByRole("heading", { level: 1, name: title })).toBeVisible();
  for (const opening of ["Oferta vencida y compra pendiente.", "Compra ya pagada.", "Unidad equivocada con cotizaciones."]) {
    await expect(main.getByRole("listitem").filter({ hasText: opening })).toBeVisible();
  }
});

test("supplier delivery evidence opens its source and preserves scope in exports", async ({ page }, testInfo) => {
  await page.goto(`${project}/reportes/proveedores?currency=ARS`);
  const panel = page.getByRole("region", { name: "Entregas y cobertura de datos" });
  await expect(panel).toBeVisible();
  const supplier = panel.locator("details").filter({ has: page.locator(`a[href="${order}"]`) });
  await expect(supplier).toHaveCount(1);
  await supplier.locator("summary").click();
  await expect(supplier.getByRole("table")).toBeVisible();
  await expect(supplier.locator(`a[href="${order}"]`)).toBeVisible();
  await expect(supplier.getByText(/Fecha prevista:/)).toBeVisible();
  await captureLayout(page, testInfo, "supplier-delivery-evidence");
  const endpoint = `/api/reports${project}/proveedores.csv?currency=ARS`;
  const csv = await page.request.get(endpoint);
  expect(csv.ok()).toBe(true);
  expect(await csv.text()).toContain("ENTREGA_OC");
  const empty = await page.request.get(`${endpoint}&dateFrom=2050-01-01`);
  expect(empty.ok()).toBe(true);
  expect(await empty.text()).not.toContain("ENTREGA_OC");
  await supplier.locator(`a[href="${order}"]`).click();
  await expect(page).toHaveURL(new RegExp(`${order}$`));
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("purchase follow-up exposes quantities and opens the original order at every viewport", async ({ page }, testInfo) => {
  await page.goto(`${project}/compras`);
  const panel = page.getByRole("region", { name: "Recepción y facturación por OC" });
  await expect(panel).toBeVisible();
  const row = panel.getByRole("article").filter({ has: page.locator(`a[href="${order}"]`) });
  const pages = panel.getByRole("navigation", { name: "Páginas de seguimiento de órdenes" });
  for (let nextPage = 2; await row.count() === 0; nextPage++) {
    const next = pages.getByRole("link", { name: "Siguiente", exact: true });
    await expect(next, "La OC original debe encontrarse en las páginas de seguimiento").toHaveAttribute("href", `${project}/compras?ocPage=${nextPage}#seguimiento-oc`);
    await next.click();
    await expect(pages.getByText(new RegExp(`^Página ${nextPage} de [0-9]+$`))).toBeVisible();
  }
  await expect(row).toHaveCount(1);
  await row.locator("summary").click();
  await expect(row.getByRole("table")).toBeVisible();
  await expect(row.getByText(/Reservar en borrador no equivale a emitir/)).toBeVisible();
  await captureLayout(page, testInfo, "purchase-follow-up");
  if (testInfo.project.name === "phone") {
    for (const link of await row.getByRole("link").all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await row.locator(`a[href="${order}"]`).click();
  await expect(page).toHaveURL(new RegExp(`${order}$`));
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("finance brief separates due windows and opens the source obligation at every viewport", async ({ page }, testInfo) => {
  await page.goto("/finanzas");
  const panel = page.getByRole("region", { name: "Resumen para decidir", exact: true });
  await expect(panel).toBeVisible();
  const receivables = panel.getByRole("region", { name: "Por cobrar", exact: true });
  const overdue = receivables.getByRole("button", { name: /^Vencidos/ });
  const upcoming = receivables.getByRole("button", { name: /^Hoy y próximos 7 días/ });
  await upcoming.click();
  await expect(upcoming).toHaveAttribute("aria-pressed", "true");
  await expect(overdue).toHaveAttribute("aria-pressed", "false");
  await overdue.click();
  await expect(overdue).toHaveAttribute("aria-pressed", "true");
  const source = receivables.getByRole("link").first();
  await expect(source).toBeVisible();
  await expect(source).toContainText("Comprobante n.º");
  const href = await source.getAttribute("href");
  expect(href).toMatch(/^\/(?:proyectos\/[^/]+|finanzas)\/cuentas-por-cobrar\//);
  await expect(panel.getByRole("region", { name: "Por pagar", exact: true })).toBeVisible();
  await captureLayout(page, testInfo, "finance-management-brief");
  for (const button of await panel.getByRole("button").all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await source.click();
  await expect(page).toHaveURL(url => `${url.pathname}${url.search}` === href);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

test("a purchase line keeps the catalog unit and offers it when correcting an explicit unit", async ({ page }) => {
  await page.goto(`${project}/ordenes-compra/nueva`);
  const product = page.getByRole("combobox", { name: "Producto", exact: true });
  const unit = page.getByRole("combobox", { name: "Unidad", exact: true });
  await expect(product).toHaveCount(1);
  await product.click();
  await page.getByRole("option", { name: /Cemento Portland demo/ }).click();
  await expect(unit).toContainText("bolsa");
  await page.getByRole("textbox", { name: "Descripción", exact: true }).fill("Cemento por bolsa");
  await expect(unit).toContainText("bolsa");

  await unit.click();
  await page.getByRole("option", { name: "kg", exact: true }).click();
  await product.click();
  await page.getByRole("option", { name: "Sin producto", exact: true }).click();
  await product.click();
  await page.getByRole("option", { name: /Cemento Portland demo/ }).click();
  await expect(unit).toHaveText("kg");
  await unit.click();
  await page.getByRole("option", { name: "bolsa", exact: true }).click();
  await expect(unit).toContainText("bolsa");
});

test("purchase forms align controls and preserve long values in light and dark themes", async ({ page }, testInfo) => {
  for (const kind of ["solicitudes-compra", "ordenes-compra"] as const) {
    await page.goto(`${project}/${kind}/nueva`);
    const submit = page.getByRole("button", { name: kind === "solicitudes-compra" ? "Guardar borrador" : "Crear orden de compra", exact: true });
    await expect(submit).toBeVisible();
    if (kind === "solicitudes-compra") {
      // Streaming can briefly retain the server copy alongside the hydrated form.
      await expect(page.locator("#pr-wbs")).toHaveCount(1);
      await page.locator("#pr-wbs").click();
      await page.getByRole("option").first().click();
    }
    const description = page.getByLabel(kind === "solicitudes-compra" ? "Descripción / material" : "Descripción", { exact: true });
    await expect(description).toHaveCount(1);
    await description.fill("Material de prueba con una descripción extensa para verificar el ancho disponible en escritorio, tablet y celular");
    const form = submit.locator("xpath=ancestor::form");
    // Measure user-facing fields, not the clipped file input behind the attachment button.
    const fields = form.getByRole("textbox").or(form.getByRole("combobox")).or(form.locator('input[type="date"]'));
    const controls = await fields.evaluateAll(elements => elements.filter(element => element.getClientRects().length > 0).map(element => {
      const rect = element.getBoundingClientRect();
      return { id: element.id, width: rect.width, height: rect.height };
    }));
    expect(controls.length).toBeGreaterThan(3);
    for (const control of controls) {
      expect(control.height, control.id).toBeGreaterThanOrEqual(testInfo.project.name === "phone" ? 44 : 40);
      expect(control.width, control.id).toBeGreaterThan(control.id === "po-supplier" ? 140 : 60);
    }
    await captureLayout(page, testInfo, `${kind}-form-light`);
    await page.getByRole("button", { name: "Cambiar tema", exact: true }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await captureLayout(page, testInfo, `${kind}-form-dark`);
  }
});

test("purchase request opens and returns to the list in a short viewport", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 500 });
  const list = `${project}/solicitudes-compra`;
  await page.goto(list);
  if (testInfo.project.name === "phone") {
    const link = page.getByRole("link", { name: "Nueva solicitud", exact: true });
    await link.click();
    await expect(page).toHaveURL(`${list}/nueva`);
    await expect(page.getByRole("heading", { name: "Nueva solicitud de compra", exact: true })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Guardar borrador", exact: true })).toBeVisible();
    await captureLayout(page, testInfo, "request-page-short-viewport");
    await page.getByRole("button", { name: "Cancelar", exact: true }).click();
    await expect(page).toHaveURL(list);
    await expect(link).toBeVisible();
    return;
  }
  const trigger = page.getByRole("button", { name: "Nueva solicitud", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Nueva solicitud de compra", exact: true });
  await expect(dialog).toBeVisible();
  const bounds = await dialog.boundingBox();
  expect(bounds!.y).toBeGreaterThanOrEqual(15);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(485);
  expect(bounds!.width).toBeLessThanOrEqual(896);
  await captureLayout(page, testInfo, "request-dialog-short-viewport");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});
