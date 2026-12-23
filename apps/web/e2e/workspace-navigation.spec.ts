import { expect as playwrightExpect, test, type Page } from "@playwright/test";
import { AI_ADV } from "../../../packages/services/src/ai/fixtures/adversarial-ids";

// Uses the D-111 dataset in a disposable loopback instance.
const expect = playwrightExpect.configure({ timeout: 45_000 });
const base = new URL(process.env.E2E_BASE_URL || "http://127.0.0.1:3000");
const first = "/proyectos/" + AI_ADV.tenantA.projectA1Id;
const second = "/proyectos/" + AI_ADV.tenantA.projectA2Id;
const projectNav = (page: Page) => page.getByRole("navigation", { name: "Navegación del proyecto" });
const companyNav = (page: Page) => page.getByRole("navigation", { name: "Navegación de empresa" });

test.use({
  channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
  colorScheme: "light",
  viewport: { width: 1440, height: 900 },
  screenshot: "only-on-failure",
  actionTimeout: 60_000,
  navigationTimeout: 90_000,
});
test.skip(process.env.BLOQER_NAV_E2E !== "1" || base.hostname !== "127.0.0.1", "Requires the isolated D-111 browser fixture");
test.setTimeout(300_000);

async function login(page: Page, email: string, destination?: string) {
  await page.goto(new URL(destination ?? "/login", base).href);
  await submitLogin(page, email, destination);
}

async function submitLogin(page: Page, email: string, destination?: string) {
  await page.locator("#login-email").fill(email);
  await page.locator("#login-password").fill(process.env.BLOQER_AI_E2E_PASSWORD!.trim());
  await page.getByRole("button", { name: /iniciar sesión/i }).click();
  await expect(page).toHaveURL((url) => url.pathname + url.search === (destination ?? "/dashboard"), { timeout: 100_000 });
}

for (const width of [360, 768]) {
  test(`T37 Cuentas móviles busca, filtra y mantiene la obra al abrir el saldo · ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 850 });
    await login(page, AI_ADV.emails.ownerA);
    await page.goto(first + "/cuentas-por-pagar");
    const view = page.getByTestId("payables-field-view");
    const account = view.locator(`[data-payable-id="${AI_ADV.tenantA.payableId}"]`);
    await expect(view.getByTestId("payables-field-chip-pending")).toHaveAttribute("aria-pressed", "true");
    await expect(account).toContainText("FP-09301");
    await view.getByTestId("payables-field-chip-paid").click();
    await expect(view.getByTestId("payables-field-chip-paid")).toHaveAttribute("aria-pressed", "true");
    await expect(account).toHaveCount(0);
    await view.getByTestId("payables-field-chip-overdue").click();
    await expect(account).toBeVisible();
    const search = view.getByTestId("payables-field-search");
    await search.fill("FP-9999999");
    await expect(view.getByTestId("payables-field-empty")).toContainText("búsqueda");
    await search.fill("fp-09301");
    await expect(account).toBeVisible();
    await page.reload();
    await expect(search).toHaveValue("fp-09301");
    await expect(view.getByTestId("payables-field-chip-overdue")).toHaveAttribute("aria-pressed", "true");
    await expect(account).toBeVisible();
    await expect(account.getByText(/^Vencid[oa]$/)).toHaveCount(1);
    await expect(account.getByText(/Saldo · ARS/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await view.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
    const open = account.getByTestId("payables-field-card-open");
    await expect(open).toBeInViewport({ ratio: 1 });
    await open.click({ trial: true });
    await page.screenshot({ path: info.outputPath(`cuentas-${width}.png`) });
    await open.click();
    await expect(page).toHaveURL(url => url.pathname === first + "/cuentas-por-pagar/" + AI_ADV.tenantA.payableId);
    await page.goto("/finanzas/cuentas-por-pagar");
    await expect(view).toBeVisible();
    await expect(account).toHaveCount(0);
  });
}

test.describe("P4 · Compras en dos empresas", () => {
  test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });

  test("cada sesión conserva su obra y su cuenta durante un corte y rechaza la otra empresa", async ({ page, browser }, info) => {
    const other = await browser.newPage({
      baseURL: base.origin, isMobile: true, hasTouch: true, viewport: { width: 430, height: 932 },
    });
    const a = { ...AI_ADV.tenantA, page, root: first, name: "Obra AI Adv A1", supplier: "Proveedor A" };
    const b = { ...AI_ADV.tenantB, page: other, root: "/proyectos/" + AI_ADV.tenantB.projectB1Id,
      name: "Obra AI Adv B1 SECRET", supplier: "Proveedor B" };
    type Site = typeof a | typeof b;
    const invoiceLink = (tab: Page) => tab.getByRole("navigation", { name: "Acciones de compras" })
      .getByRole("link", { name: "Nueva factura", exact: true });

    async function checkOrders(own: Site, foreign: Site) {
      const tab = own.page;
      await tab.goto(own.root + "/compras");
      await expect(tab.getByRole("heading", { name: "Tablero de compras" })).toBeVisible();
      await expect(invoiceLink(tab)).toHaveAttribute("href", own.root + "/facturas-proveedor?create=1");
      await tab.getByRole("group", { name: "Órdenes de compra" }).getByText("Por aprobar", { exact: true }).tap();
      const order = tab.locator(`a[href="${own.root}/ordenes-compra/${own.poId}"]`);
      await expect(order).toBeVisible();
      await expect(tab.locator(`a[href$="/${foreign.poId}"]`)).toHaveCount(0);
      await expect(tab.getByRole("main")).not.toContainText(foreign.name);
      expect(await tab.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await tab.screenshot({ path: info.outputPath("compras-" + tab.viewportSize()!.width + ".png") });
    }

    async function checkDebt(own: Site, foreign: Site) {
      const tab = own.page;
      await tab.goto(own.root + "/cuentas-por-pagar");
      const card = tab.locator(`[data-payable-id="${own.payableId}"]`);
      // Both tenants use the same supplier invoice number.
      await expect(card).toContainText("FP-09301");
      await expect(card).toContainText(own.supplier);
      await expect(tab.locator(`[data-payable-id="${foreign.payableId}"]`)).toHaveCount(0);
      await card.getByTestId("payables-field-card-open").tap();
      await expect(tab).toHaveURL(url => url.pathname === own.root + "/cuentas-por-pagar/" + own.payableId);
      const detail = tab.getByTestId("payables-field-detail");
      await expect(detail).toContainText(own.name);
      await expect(detail).toContainText(own.supplier);
      await expect(detail).not.toContainText(foreign.name);
      await expect(detail.getByTestId("payables-field-invoice-link"))
        .toHaveAttribute("href", own.root + "/facturas-proveedor/" + own.supplierInvoiceId);
    }

    async function checkDenials(own: Site, foreign: Site) {
      const tab = own.page;
      await tab.goto(own.root + "/cuentas-por-pagar/" + foreign.payableId);
      const missing = tab.getByRole("heading", { name: "No encontramos esta página" });
      await expect(missing).toBeVisible();
      await expect(tab.getByTestId("payables-field-detail")).toHaveCount(0);
      await tab.goto(foreign.root + "/compras");
      // The project layout can redirect to the dashboard or show the app's 404.
      await expect.poll(async () => new URL(tab.url()).pathname === "/dashboard" || await missing.isVisible()).toBe(true);
      await expect(tab.getByRole("heading", { name: "Tablero de compras" })).toHaveCount(0);
      await expect(tab.locator("body")).not.toContainText(foreign.name);
    }

    try {
      await Promise.all([login(page, AI_ADV.emails.ownerA), login(other, AI_ADV.emails.ownerB)]);
      await Promise.all([checkOrders(a, b), checkOrders(b, a)]);
      await invoiceLink(page).tap();
      const dialog = page.getByRole("dialog", { name: "Nueva factura de proveedor" });
      await expect(dialog).toContainText(a.name);
      const description = dialog.getByLabel("Descripción", { exact: true });
      const save = dialog.getByRole("button", { name: "Guardar borrador", exact: true });
      await expect(save).toBeEnabled();
      const submissions: string[] = [];
      page.on("request", request => {
        const { pathname } = new URL(request.url());
        if (request.method() === "POST" && (pathname === first + "/facturas-proveedor" || pathname === "/api/ai/supplier-invoice-preview")) {
          submissions.push(pathname);
        }
      });
      try {
        await page.context().setOffline(true);
        await expect(dialog.getByText(/^Sin conexión/)).toBeVisible();
        await expect(dialog).toContainText("Si la cerrás, perdés los datos que escribiste");
        await expect(save).toBeDisabled();
        await description.fill("Renglón de prueba de la obra A");
        await page.screenshot({ path: info.outputPath("factura-manual-sin-conexion.png") });
        await checkDebt(b, a);
      } finally {
        await page.context().setOffline(false);
      }
      await expect(save).toBeEnabled();
      await expect(description).toHaveValue("Renglón de prueba de la obra A");
      await expect(dialog).toContainText(a.name);
      await expect(dialog).not.toContainText(b.name);
      expect(submissions).toEqual([]);
      await dialog.getByRole("button", { name: "Cancelar", exact: true }).tap();
      await expect(dialog).toHaveCount(0);
      await checkDebt(a, b);
      await Promise.all([checkDenials(a, b), checkDenials(b, a)]);
    } finally {
      await other.close();
    }
  });
});

for (const width of [360, 1440]) {
  test(`T38 al cambiar de empresa en otra pestaña se cierra el ingreso anterior · ${width}px`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 850 });
    const a = { email: AI_ADV.emails.ownerA, site: AI_ADV.tenantA.projectA1Id };
    const b = { email: AI_ADV.emails.ownerB, site: AI_ADV.tenantB.projectB1Id };
    const [original, next] = width === 360 ? [a, b] as const : [b, a] as const;
    await login(page, original.email);
    const other = await context.newPage();
    await other.setViewportSize({ width, height: 850 });
    await other.goto("/dashboard");
    await other.goto("/proyectos");
    expect(new URL(other.url()).pathname).toBe("/proyectos");
    const inbox = (id: string) => "/ingreso-documental?projectId=" + id;
    await page.goto(inbox(original.site));
    const workspace = page.getByRole("region", { name: "Cargar documentos" });
    await expect(workspace).toBeVisible();
    await expect(page.getByText(/Comprobantes de esta obra/)).toBeVisible();
    const verifyAccount = async (tab: Page, email: string) => {
      await tab.getByRole("button", { name: "Menú de cuenta" }).click({ timeout: 15_000 });
      await expect(tab.getByText(email, { exact: true })).toBeVisible({ timeout: 10_000 });
      await tab.keyboard.press("Escape");
    };
    await verifyAccount(page, original.email);
    await other.getByRole("button", { name: "Menú de cuenta" }).click();
    await other.getByRole("menuitem", { name: "Cerrar sesión" }).click();
    await expect(other).toHaveURL(new URL("/login", base).href, { timeout: 15_000 });
    const reopen = page.getByRole("button", { name: "Volver a abrir Ingreso documental" });
    await expect(reopen).toBeVisible();
    await expect(workspace).toHaveCount(0);

    // Use the form shown by sign-out. Do not start a second navigation to /login.
    await expect(other.locator("#login-email")).toBeVisible({ timeout: 15_000 });
    await submitLogin(other, next.email);
    await verifyAccount(other, next.email);
    await other.goto("/proyectos");
    expect(new URL(other.url()).pathname).toBe("/proyectos");
    await verifyAccount(other, next.email);
    await other.reload();
    await verifyAccount(other, next.email);
    const landing = await other.goto(inbox(next.site));
    expect(new URL(other.url()).pathname).toBe("/ingreso-documental");
    expect(landing?.status()).toBe(200);
    await expect(other.getByRole("region", { name: "Cargar documentos" })).toBeVisible({ timeout: 15_000 });
    await expect(reopen).toBeVisible();
    await expect(workspace).toHaveCount(0);
    await reopen.click();
    await expect(page.getByRole("heading", { name: "No encontramos esta página" })).toBeVisible();
    await expect(workspace).toHaveCount(0);
    await page.goto(inbox(next.site));
    await expect(workspace).toBeVisible();
    await verifyAccount(page, next.email);
  });
}

test("la búsqueda del selector sobrevive al cambio inmediato de vista y a una página guardada que dejó de existir", async ({ page }) => {
  await login(page, AI_ADV.emails.ownerA);
  await companyNav(page).getByRole("link", { name: "Proyectos", exact: true }).click();
  const main = page.getByRole("main");
  const search = main.getByRole("textbox", { name: "Buscar proyectos por nombre, código o ciudad" });
  await search.fill("AIA-A2");
  await main.getByRole("button", { name: "Tabla", exact: true }).click();
  await expect(page).toHaveURL((url) => url.searchParams.get("search") === "AIA-A2" && url.searchParams.get("view") === "table", { timeout: 6_000 });
  await expect(main.getByRole("row").filter({ hasText: "AIA-A2" })).toBeVisible();
  await expect(main.getByRole("row").filter({ hasText: "AIA-A1" })).toHaveCount(0);
  const bookmark = new URL(page.url());
  bookmark.searchParams.set("page", "8");
  await page.goto(bookmark.href);
  await expect(page).toHaveURL((url) => url.pathname === "/proyectos" && !url.searchParams.has("page") && url.searchParams.get("view") === "table");
  await expect(search).toHaveValue("AIA-A2");
  await expect(main.getByRole("row").filter({ hasText: "AIA-A2" })).toBeVisible();
});

test("empresa → tarjetas → obra A → seguimiento → tabla → obra B → empresa", async ({ page }, info) => {
  await login(page, AI_ADV.emails.ownerA);
  await expect(companyNav(page).getByRole("link")).toHaveCount(10);
  await companyNav(page).getByRole("link", { name: "Proyectos", exact: true }).click();
  const main = page.getByRole("main");
  await expect(main.getByRole("button", { name: "Tarjetas" })).toHaveAttribute("aria-pressed", "true");
  await expect(main.getByRole("link", { name: /AIA-A2/ })).toBeVisible();
  await expect(main.locator('a[href="/proyectos/' + AI_ADV.tenantB.projectB1Id + '"]')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("proyectos-tarjetas.png") });
  await main.getByRole("link", { name: /AIA-A1/ }).click();
  await expect(page).toHaveURL((url) => url.pathname === first);
  await expect(projectNav(page).getByRole("link")).toHaveCount(15);
  await projectNav(page).getByRole("link", { name: "Seguimiento técnico" }).click();
  const technical = page.getByRole("navigation", { name: "Vistas de Seguimiento técnico" });
  await technical.getByRole("link", { name: "Consultas técnicas" }).click();
  await page.getByRole("link", { name: "Agenda de vencimientos" }).click();
  const inAgenda = (url: URL) => url.pathname === first + "/consultas-tecnicas" && url.searchParams.get("vista") === "agenda";
  await expect(page).toHaveURL(inAgenda);
  await page.reload();
  await expect(page).toHaveURL(inAgenda);
  await expect(technical.locator('[aria-current="page"]')).toHaveText("Consultas técnicas");
  await expect(projectNav(page).locator('[aria-current="page"]')).toHaveText("Seguimiento técnico");
  await expect(page.getByRole("complementary").getByText("AIA-A1", { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath("seguimiento-tecnico.png") });
  await technical.getByRole("link", { name: "Órdenes de cambio" }).click();
  await main.getByRole("link", { name: "Nueva orden de cambio" }).click();
  await expect(main.getByRole("heading", { name: "Nueva orden de cambio" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Ubicación" }).getByText("Nueva orden de cambio", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Cambiar de obra" }).click();
  await main.getByRole("button", { name: "Tabla" }).click();
  const row = main.getByRole("row").filter({ hasText: "AIA-A2" });
  await expect(row).toBeVisible();
  await page.screenshot({ path: info.outputPath("proyectos-tabla.png") });
  await row.getByRole("link", { name: "Ver", exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === second && !url.search);
  await expect(page.getByRole("complementary").getByText("AIA-A2", { exact: true })).toBeVisible();
  await page.goBack();
  await expect(main.getByRole("button", { name: "Tabla" })).toHaveAttribute("aria-pressed", "true");
  await page.goForward();
  await expect(page).toHaveURL((url) => url.pathname === second);
  await projectNav(page).getByRole("link", { name: "Finanzas de obra" }).click();
  await page.getByRole("navigation", { name: "Secciones de Finanzas de obra" }).getByRole("link", { name: "Proveedores" }).click();
  const suppliers = page.getByRole("navigation", { name: "Vistas de Proveedores" });
  await suppliers.getByRole("link", { name: "Pagos" }).click();
  await expect(suppliers.locator('[aria-current="page"]')).toHaveText("Pagos");
  await expect(page).toHaveURL((url) => url.pathname === second + "/pagos");
  await page.getByRole("link", { name: "Inicio de empresa" }).click();
  await expect(companyNav(page).getByRole("link", { name: "Inicio", exact: true })).toHaveAttribute("aria-current", "page");
  await page.goto(new URL("/proyectos/" + AI_ADV.tenantB.projectB1Id, base).href);
  await expect(page).toHaveURL((url) => url.pathname === "/dashboard");
  await expect(projectNav(page)).toHaveCount(0);
});

test("visor de proyecto en móvil y tablet conserva los accesos de su obra y las preferencias personales", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, AI_ADV.emails.viewerNoProcA);
  const field = page.getByRole("navigation", { name: "Navegación de campo" });
  await field.getByRole("link", { name: "Obra", exact: true }).click();
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: /AIA-A2/ })).toHaveCount(0);
  await main.getByRole("link", { name: /AIA-A1/ }).click();
  await expect(field.getByRole("link", { name: "Obra", exact: true })).toHaveAttribute("href", first);
  await field.getByRole("button", { name: "Más" }).click();
  await expect(page.getByRole("dialog").getByRole("link", { name: "Libro de obra" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(field.getByRole("button", { name: "Más" })).toBeFocused();
  const toggle = page.locator("#shell-sidebar-toggle");
  await toggle.click();
  await expect(projectNav(page).getByRole("link", { name: "Compras", exact: true })).toHaveCount(0);
  await projectNav(page).getByRole("link", { name: "Seguimiento técnico" }).click();
  const tabs = page.getByRole("navigation", { name: "Vistas de Seguimiento técnico" });
  await tabs.getByRole("link", { name: "Consultas técnicas" }).click();
  await expect(tabs.getByRole("link", { name: "Órdenes de cambio" })).toHaveCount(0);
  await expect(main.getByRole("link", { name: "Nueva consulta" })).toHaveCount(0);
  await expect(tabs.locator('[aria-current="page"]')).toHaveText("Consultas técnicas");
  await expect(page.getByRole("navigation", { name: "Ubicación" }).getByText("Obra AI Adv A1", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Cambiar tema" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  for (const width of [390, 430, 767, 768, 1023, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const layout = await tabs.evaluate((nav) => {
      const content = nav.closest("main")!;
      const section = nav.getBoundingClientRect();
      const frame = content.getBoundingClientRect();
      const links = [...nav.querySelectorAll("a")];
      return {
        centered: Math.abs((section.left - frame.left) - (frame.right - section.right)) < 20,
        fits: links.every((link) => link.scrollWidth <= link.clientWidth + 1),
        touch: Math.min(...links.map((link) => link.getBoundingClientRect().height)),
        overflows: document.documentElement.scrollWidth > innerWidth,
      };
    });
    expect(layout.centered).toBe(true);
    expect(layout.fits).toBe(true);
    expect(layout.overflows).toBe(false);
    if (width < 1024) expect(layout.touch).toBeGreaterThanOrEqual(44);
    if (width < 480) {
      const location = page.getByRole("navigation", { name: "Ubicación" });
      await expect(location.locator('[role="presentation"]:visible')).toHaveCount(0);
    }
    if (width === 390 || width === 768) await page.screenshot({ path: info.outputPath("consultas-" + width + ".png"), animations: "disabled" });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await toggle.click();
  await page.getByRole("dialog").getByRole("link", { name: "Cambiar de obra" }).click();
  await expect(main.getByRole("heading", { name: "Proyectos" })).toBeVisible();
  await expect(main.getByRole("button", { name: "Tarjetas" })).toBeEnabled();
  await page.getByRole("button", { name: "Menú de cuenta" }).click();
  await page.getByRole("menuitem", { name: "Preferencias de notificaciones" }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/configuracion/notificaciones");
});

test("Ayuda vuelve a ofrecer el selector si el usuario perdió la obra recordada", async ({ page }) => {
  await login(page, AI_ADV.emails.viewerNoProcA, first);
  const article = new URL("/ayuda/hub-reportes-de-obra", base);
  await expect.poll(async () => (await page.context().cookies()).find((cookie) => cookie.name === "bloqer-last-project-id")?.value).toBe(AI_ADV.tenantA.projectA1Id);
  await page.goto(article.href);
  const main = page.getByRole("main");
  await expect(main.getByRole("link", { name: "Reportes del proyecto" })).toHaveAttribute("href", first + "/reportes");
  await expect(main.getByRole("link", { name: "Envíos programados", exact: true })).toHaveCount(0);
  await page.context().addCookies([{ name: "bloqer-last-project-id", value: AI_ADV.tenantA.projectA2Id, url: base.origin }]);
  await page.reload();
  await expect(main.getByRole("link", { name: "Elegí una obra" })).toHaveAttribute("href", "/proyectos");
  await expect(main.locator('a[href^="' + second + '"]')).toHaveCount(0);
  await expect(main.getByRole("link", { name: "Reportes de la empresa" })).toHaveAttribute("href", "/reportes");
});

test.describe("interacción táctil", () => {
  test.use({ hasTouch: true, viewport: { width: 768, height: 1024 } });

  test("los controles de tablet mantienen 44 px y Registrar revalida la obra antes de mostrar acciones", async ({ page }) => {
    await login(page, AI_ADV.emails.ownerA);
    await page.goto(new URL("/proyectos", base).href);
    await expect(page.getByRole("main").getByRole("button", { name: "Tarjetas" })).toBeEnabled();
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
    for (const control of [
      page.locator("#shell-sidebar-toggle"), page.locator('header a[aria-label="Ayuda"]'),
      page.locator('header button[aria-label^="Notificaciones"]'), page.locator('header button[aria-label="Cambiar tema"]'),
      page.getByRole("button", { name: "Menú de cuenta" }), page.getByRole("button", { name: "Tarjetas" }),
      page.getByRole("button", { name: "Tabla" }), page.getByRole("combobox", { name: "Filtrar proyectos por estado" }),
      page.getByRole("textbox", { name: "Buscar proyectos por nombre, código o ciudad" }),
    ]) {
      await expect(control).toBeVisible();
      const bounds = await control.boundingBox();
      expect(bounds?.height).toBeGreaterThanOrEqual(44);
      expect(bounds?.width).toBeGreaterThanOrEqual(44);
    }
    await page.getByRole("main").getByRole("link", { name: /AIA-A1/ }).click();
    await expect(page).toHaveURL((url) => url.pathname === first);
    await expect(page.getByRole("heading", { name: "Obra AI Adv A1", exact: true })).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    const field = page.getByRole("navigation", { name: "Navegación de campo" });
    await expect(field.getByRole("link", { name: "Obra", exact: true })).toHaveAttribute("href", first);
    let releaseResponse = () => {};
    const heldResponse = new Promise<void>((resolve) => { releaseResponse = resolve; });
    await page.route("**/api/field/projects", async (route) => {
      await heldResponse;
      await route.fulfill({ status: 503, body: "" });
    }, { times: 1 });
    await field.getByRole("button", { name: "Registrar" }).click();
    const sheet = page.getByRole("dialog", { name: "Registrar", exact: true });
    try {
      await expect(sheet.getByRole("status")).toHaveText("Cargando obras…");
      await expect(sheet.getByRole("button", { name: "Nuevo parte" })).toHaveCount(0);
    } finally {
      releaseResponse();
    }
    await expect(sheet.getByRole("alert")).toHaveText("No pudimos cargar las obras.");
    await sheet.getByRole("button", { name: "Reintentar" }).click();
    await expect(sheet.getByText(/AIA-A1 · /)).toBeVisible();
    await sheet.getByRole("button", { name: "Nuevo parte" }).click();
    await expect(page).toHaveURL((url) => url.pathname === first + "/libro-obra/nuevo");
    await expect(page.getByRole("heading", { name: "Nuevo parte de obra" })).toBeVisible();
  });
});

test("el jefe de obra puede cambiar de obra al recibir una segunda asignación", async ({ browser, page }) => {
  await login(page, AI_ADV.emails.ownerA);
  await page.goto(new URL("/configuracion/equipo?view=table", base).href);
  const member = page.getByRole("row").filter({ hasText: AI_ADV.emails.pmA });
  await member.getByRole("link", { name: "Detalle" }).click();
  const secondAssignment = page.getByRole("checkbox", { name: /AIA-A2/ });
  await expect(secondAssignment).not.toBeChecked();
  const manager = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  async function saveAccess() {
    await page.getByRole("button", { name: "Guardar acceso a obras" }).click();
    await expect(page.getByText("Asignaciones guardadas.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Guardar acceso a obras" })).toBeEnabled();
  }
  try {
    await secondAssignment.check();
    await saveAccess();
    await login(manager, AI_ADV.emails.pmA);
    await companyNav(manager).getByRole("link", { name: "Proyectos", exact: true }).click();
    await manager.getByRole("main").getByRole("link", { name: /AIA-A1/ }).click();
    await expect(manager).toHaveURL((url) => url.pathname === first);
    await expect(manager.getByRole("complementary").getByText("AIA-A1", { exact: true })).toBeVisible();
    await manager.getByRole("link", { name: "Cambiar de obra" }).click();
    await expect(manager).toHaveURL((url) => url.pathname === "/proyectos");
    await manager.getByRole("main").getByRole("link", { name: /AIA-A2/ }).click();
    await expect(manager).toHaveURL((url) => url.pathname === second);
    await expect(projectNav(manager).getByRole("link", { name: "Configuración de obra" })).toBeVisible();
  } finally {
    await secondAssignment.uncheck();
    await saveAccess();
  }
  await manager.reload();
  await expect(manager).toHaveURL((url) => url.pathname === "/dashboard");
  await companyNav(manager).getByRole("link", { name: "Proyectos", exact: true }).click();
  await expect(manager.getByRole("main").getByRole("link", { name: /AIA-A1/ })).toBeVisible();
  await expect(manager.getByRole("main").getByRole("link", { name: /AIA-A2/ })).toHaveCount(0);
  await manager.close();
});

test("el jefe sin asignaciones llega al listado vacío", async ({ page }) => {
  await login(page, AI_ADV.emails.emptyPmA);
  await companyNav(page).getByRole("link", { name: "Proyectos", exact: true }).click();
  await expect(page.getByRole("main").getByText("Sin proyectos", { exact: true })).toBeVisible();
  await expect(projectNav(page)).toHaveCount(0);
});

test("los enlaces a recursos, recepciones y consumos conservan su contexto", async ({ page }) => {
  await login(page, AI_ADV.emails.ownerA);
  await page.goto(new URL(first + "/materiales?tab=varianza", base).href);
  await expect(projectNav(page).locator('[aria-current="page"]')).toHaveText("Recursos de obra");
  await expect(page.getByRole("navigation", { name: "Vistas de Recursos de obra" }).locator('[aria-current="page"]')).toHaveText("Materiales");
  await expect(page.getByRole("main").getByRole("tab", { name: /Varianza/ })).toHaveAttribute("aria-selected", "true");
  await page.goto(new URL(first + "/ordenes-compra/" + AI_ADV.tenantA.poId, base).href);
  const buying = page.getByRole("navigation", { name: "Vistas de Compras" });
  await expect(buying.locator('[aria-current="page"]')).toHaveText("Órdenes de compra");
  await page.getByRole("link", { name: "Ver todas las recepciones" }).click();
  await expect(buying.locator('[aria-current="page"]')).toHaveText("Recepciones");
  await page.goto(new URL(first + "/consumos?create=1", base).href);
  await expect(page.getByRole("dialog", { name: "Registrar consumo" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Cambiar de obra" }).click();
  await page.getByRole("main").getByRole("link", { name: /AIA-A2/ }).click();
  await expect(page).toHaveURL((url) => url.pathname === second && !url.search);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("un enlace guardado reabre la obra tras iniciar sesión y otra pestaña conserva el contexto de empresa", async ({ page }) => {
  await login(page, AI_ADV.emails.ownerA, second + "/cobranzas");
  await expect(projectNav(page).locator('[aria-current="page"]')).toHaveText("Finanzas de obra");
  const customers = page.getByRole("navigation", { name: "Vistas de Clientes" });
  await expect(customers.locator('[aria-current="page"]')).toHaveText("Cobranzas");
  const [company] = await Promise.all([
    page.context().waitForEvent("page"),
    page.getByRole("link", { name: "Cambiar de obra" }).click({ modifiers: ["ControlOrMeta"] }),
  ]);
  await expect(company).toHaveURL((url) => url.pathname === "/proyectos");
  await company.getByRole("main").getByRole("link", { name: /Nuevo proyecto/ }).click();
  await expect(company).toHaveURL((url) => url.pathname === "/proyectos/nuevo");
  await expect(companyNav(company).locator('[aria-current="page"]')).toHaveText("Proyectos");
  await expect(projectNav(company)).toHaveCount(0);
  await companyNav(company).getByRole("link", { name: "Reportes", exact: true }).click();
  await company.getByRole("main").getByRole("link", { name: "Reportes programados" }).click();
  await expect(company.getByRole("main").getByRole("heading", { name: "Reportes programados" })).toBeVisible();
  await company.close();
  await expect(page).toHaveURL((url) => url.pathname === second + "/cobranzas");
  await expect(page.getByRole("complementary").getByText("AIA-A2", { exact: true })).toBeVisible();
});

test("el panel sigue siendo navegable con el espacio equivalente a 200 % en un escritorio de 1440 px", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 720, height: 450 }, deviceScaleFactor: 2 });
  try {
    await login(page, AI_ADV.emails.ownerA);
    const fieldProject = page.getByRole("navigation", { name: "Navegación de campo" }).getByRole("link", { name: "Obra", exact: true });
    await fieldProject.click();
    await page.getByRole("main").getByRole("link", { name: /AIA-A2/ }).click();
    await expect(page).toHaveURL((url) => url.pathname === second);
    await expect(fieldProject).toHaveAttribute("href", second);
    const toggle = page.locator("#shell-sidebar-toggle");
    await toggle.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Menú de navegación" });
    await expect(dialog.getByRole("link", { name: "Cambiar de obra" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(toggle).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    await page.close();
  }
});
