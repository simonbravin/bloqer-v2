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
  await page.locator("#login-email").fill(email);
  await page.locator("#login-password").fill(process.env.BLOQER_AI_E2E_PASSWORD!.trim());
  await page.getByRole("button", { name: /iniciar sesión/i }).click();
  await expect(page).toHaveURL((url) => url.pathname + url.search === (destination ?? "/dashboard"), { timeout: 100_000 });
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
