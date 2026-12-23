import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, test, type BrowserContext, type Page } from "@playwright/test";

import { signInAs } from "./fixtures/jobsite-log-draft";
import { AI_ADV } from "../../../packages/services/src/ai/fixtures/adversarial-ids";

// Disposable local pilot only. Browser profiles and originals are synthetic.
// No external file storage, provider or financial write is needed for these tests.
test.skip(process.env.BLOQER_INVOICE_CHAT_E2E !== "1", "Requires the isolated local invoice chat fixture");
test.use({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined, locale: "es-AR", isMobile: true, hasTouch: true,
  viewport: { width: 360, height: 800 } });
test.describe.configure({ timeout: 240_000, retries: 0 });
const navigation = process.env.BLOQER_NAV_E2E === "1";
const project = navigation ? `/proyectos/${AI_ADV.tenantA.projectA1Id}` : "/proyectos/a0000010-0000-4000-8000-000000000010";
const hub = project + "/compras";
const invoice = project + "/facturas-proveedor?create=1";
const name = "foto-sintetica-obra.png";
const photo = { name, mimeType: "image/png", buffer: Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64") };
const preview = "**/api/ai/supplier-invoice-preview";
const dialogFor = (page: Page) => page.getByRole("dialog", { name: "Nueva factura de proveedor" });
const chatFor = (page: Page) => page.getByRole("dialog", { name: "Cargar factura" });

test.beforeEach(({ baseURL }) => {
  const app = new URL(baseURL!);
  expect(app.hostname).toBe("127.0.0.1");
  expect(process.env.CI).toBe("true");
  expect(process.env.BLOQER_AI_BASE_URL).toBe("http://127.0.0.1:" + (Number(app.port) + 20000) + "/v1");
});

async function login(page: Page) {
  page.setDefaultNavigationTimeout(90_000);
  await signInAs(page, navigation ? AI_ADV.emails.ownerA : process.env.E2E_USER_EMAIL!);
}

async function widthCheck(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
}

async function capture(page: Page) {
  await page.goto(invoice);
  const dialog = dialogFor(page);
  await expect(dialog).toBeVisible({ timeout: 60_000 });
  await dialog.getByRole("button", { name: /Desde un comprobante/ }).click({ timeout: 45_000 });
  await expect(dialog.getByText(/Preparando este dispositivo/)).toHaveCount(0, { timeout: 45_000 });
  await expect(dialog.getByRole("button", { name: "Reintentar acceso" })).toHaveCount(0);
  return dialog;
}

async function openChat(page: Page) {
  await page.goto(hub);
  await page.getByRole("button", { name: "Preguntale a Bloqer", exact: true }).click({ timeout: 45_000 });
  await page.getByRole("button", { name: "Cargar factura", exact: true }).click({ timeout: 30_000 });
  const dialog = chatFor(page);
  await expect(dialog.getByRole("button", { name: "Adjuntar PDF o foto" })).toBeVisible({ timeout: 60_000 });
  await expect(dialog.getByText(/Preparando este dispositivo/)).toHaveCount(0, { timeout: 45_000 });
  return dialog;
}

// Headless Chromium does not open the native camera. Dispatch its visibility
// transitions around a synthetic image while the network is really disabled.
async function cameraVisibility(page: Page, hidden: boolean) {
  await page.evaluate(value => {
    Object.defineProperty(document, "hidden", { configurable: true, value });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: value ? "hidden" : "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
}

async function interceptReads(ctx: BrowserContext, onRead: () => void) {
  await ctx.route(preview, route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { enabled: true } });
    onRead();
    return route.fulfill({ status: 503, json: { error: "Lectura de prueba interrumpida" } });
  });
}

test("purchasing keeps eight filters, direct actions, history and touch targets across viewports", async ({ page }, info) => {
  await login(page);
  await page.goto(hub);
  const actions = page.getByRole("navigation", { name: "Acciones de compras" });
  await expect(actions).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Recepción y facturación por OC", { exact: true })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText("Obra Demo Norte", { exact: true }).filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 });
  for (const width of [320, 360, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: width < 768 ? 800 : 960 });
    await widthCheck(page);
    const actionRows = new Set<number>();
    for (const label of ["Nueva solicitud", "Nueva OC", "Recibir", "Nueva factura"]) {
      const action = actions.getByRole("link", { name: label, exact: true });
      await expect(action).toHaveAttribute("href", /\?create=1$/);
      expect(label.toLowerCase()).toContain((await action.innerText()).trim().toLowerCase());
      const rect = await action.boundingBox();
      expect(rect!.height).toBeGreaterThanOrEqual(44);
      expect(rect!.width).toBeGreaterThanOrEqual(44);
      actionRows.add(Math.round(rect!.y));
      expect(await action.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    }
    expect(actionRows.size).toBe(1);
    await expect(page.locator('a[href*="compras?vista="][title]')).toHaveCount(8);
    await page.screenshot({ path: info.outputPath("compras-" + width + ".png") });
  }
  await page.setViewportSize({ width: 360, height: 800 });
  await page.getByText("Consultas y reportes", { exact: true }).click();
  await expect(page.getByRole("navigation", { name: "Accesos rápidos" }).getByText("Facturas de proveedor")).toBeVisible();
  await page.getByText("Consultas y reportes", { exact: true }).click();
  await page.getByRole("group", { name: "Órdenes de compra" }).getByText("Por recibir", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "Órdenes por recibir" })).toBeVisible({ timeout: 40_000 });
  await page.getByRole("link", { name: "Quitar filtro" }).click();
  await expect(page.getByText("Recepción y facturación por OC", { exact: true })).toBeVisible({ timeout: 40_000 });
  await actions.getByRole("link", { name: "Recibir", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Elegí la orden de compra" })).toBeVisible({ timeout: 110_000 });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Elegí la orden de compra" })).toHaveCount(0);
  await expect(page).toHaveURL(url => url.pathname.endsWith("/recepciones") && !url.searchParams.has("create"));
  await expect(page.getByRole("button", { name: "Nueva recepción" })).toBeFocused();
  await widthCheck(page);
});

test("a phone reopens the encrypted photo after a full browser restart and waits for explicit reading", async ({ baseURL }, info) => {
  const profile = await mkdtemp(join(tmpdir(), "bloqer-purchase-mobile-"));
  let reads = 0;
  const launch = () => chromium.launchPersistentContext(profile, {
    baseURL, channel: process.env.PLAYWRIGHT_CHANNEL || undefined, headless: true, locale: "es-AR",
    isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 },
  });
  let ctx: BrowserContext | undefined;
  try {
    ctx = await launch();
    await interceptReads(ctx, () => reads++);
    const first = await ctx.newPage();
    await login(first);
    const dialog = await capture(first);
    await ctx.setOffline(true);
    await expect(dialog.getByText(/^Sin conexión/).first()).toBeVisible();
    await dialog.locator('input[capture="environment"]').setInputFiles(photo);
    await expect(dialog.getByText(/Original guardado en este dispositivo/)).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Leer comprobante" })).toBeDisabled();
    await first.screenshot({ path: info.outputPath("factura-sin-senal.png") });
    expect(reads).toBe(0);
    await ctx.close();
    ctx = await launch();
    await interceptReads(ctx, () => reads++);
    const again = await ctx.newPage();
    again.setDefaultNavigationTimeout(90_000);
    await again.goto(invoice);
    if (new URL(again.url()).pathname === "/login") {
      await login(again);
      await again.goto(invoice);
    }
    const restored = dialogFor(again);
    await expect(restored).toBeVisible({ timeout: 60_000 });
    const resume = restored.getByRole("button", { name: /foto-sintetica-obra.png.*Retomar/ });
    await expect(resume).toBeVisible({ timeout: 45_000 });
    await again.screenshot({ path: info.outputPath("factura-al-volver.png") });
    await resume.click();
    const read = restored.getByRole("button", { name: "Leer comprobante" });
    await expect(read).toBeEnabled({ timeout: 45_000 });
    expect(reads).toBe(0);
    await read.click();
    await expect.poll(() => reads).toBe(1);
    await expect(restored.getByRole("button", { name: "Reemplazar " + name })).toBeVisible();
    await widthCheck(again);
  } finally {
    await ctx?.close();
    await rm(profile, { recursive: true, force: true, maxRetries: 4 });
  }
});

test("returning from the camera offline protects the chat, then restores only the chosen worksite", async ({ page, context }, info) => {
  let reads = 0;
  await interceptReads(context, () => reads++);
  await login(page);
  const dialog = await openChat(page);
  await expect(dialog.getByRole("button", { name: "Sacar foto" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Reintentar acceso" })).toHaveCount(0);
  await context.setOffline(true);
  await expect(dialog.getByText(/^Sin conexión/).first()).toBeVisible();
  await cameraVisibility(page, true);
  await dialog.locator('input[capture="environment"]').setInputFiles(photo);
  await cameraVisibility(page, false);
  await expect(dialog.getByText(/Original guardado en este dispositivo/).filter({ visible: true })).toBeVisible();
  await expect(dialog.getByText(name)).not.toBeVisible();
  await expect(dialog.getByText("Ver original")).not.toBeVisible();
  await expect(dialog.getByRole("button", { name: "Leer comprobante" })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("chat-camara.png") });
  await page.close();
  await context.setOffline(false);
  const again = await context.newPage();
  again.setDefaultNavigationTimeout(90_000);
  const reopened = await openChat(again);
  await expect(reopened.getByRole("button", { name: /foto-sintetica-obra.png.*Retomar/ })).toBeVisible({ timeout: 30_000 });
  await reopened.locator("#chat-invoice-target").click();
  await again.getByRole("option", { name: /Sin obra/ }).click();
  await expect(reopened.getByRole("button", { name: "Adjuntar PDF o foto" })).toBeVisible({ timeout: 30_000 });
  await expect(reopened.getByText(/foto-sintetica-obra.png/)).toHaveCount(0);
  await reopened.locator("#chat-invoice-target").click();
  await again.getByRole("option", { name: /Obra Demo Norte/ }).click();
  await reopened.getByRole("button", { name: /foto-sintetica-obra.png.*Retomar/ }).click({ timeout: 30_000 });
  await expect(reopened.getByRole("button", { name: "Leer comprobante" })).toBeEnabled();
  await widthCheck(again);
  expect(reads).toBe(0);
});

test("a phone keeps the receipt in the current tab and needs a new save after reconnecting", async ({ page, context }) => {
  await login(page);
  await page.goto(project + "/recepciones?create=1");
  const dialog = page.getByRole("dialog", { name: "Elegí la orden de compra" });
  await dialog.locator('a[href$="/recepciones/nueva"]').first().click({ timeout: 60_000 });
  const save = page.getByRole("button", { name: "Guardar borrador", exact: true });
  await expect(save).toBeEnabled({ timeout: 90_000 });
  const item = page.locator('input[id^="receipt-qty-"]').filter({ visible: true }).first();
  await expect(item).toBeVisible();
  await item.fill("0,5");
  await item.blur();
  const quantity = await item.inputValue();
  const original = page.url();
  await context.setOffline(true);
  await expect(page.getByText(/Sin conexión. Mantené abierta esta pestaña y conservá el remito/)).toBeVisible();
  await expect(save).toBeDisabled();
  await context.setOffline(false);
  await expect(save).toBeEnabled();
  await expect(item).toHaveValue(quantity);
  expect(page.url()).toBe(original);
  await widthCheck(page);
});

test("a camera file outside the limit stays private offline and the chat can retry device access", async ({ page, context }) => {
  await login(page);
  let failed = true;
  await context.route("**/api/documents/invoice-capture-key", route => failed ?
    route.fulfill({ status: 503, json: { error: "Sin conexión con el servidor" } }) : route.continue());
  const chat = await openChat(page);
  const retry = chat.getByRole("button", { name: "Reintentar acceso" });
  await expect(retry).toBeVisible();
  failed = false;
  await retry.click();
  await expect(retry).toHaveCount(0);
  await expect(chat.getByText(/Preparando este dispositivo/)).toHaveCount(0);
  await context.setOffline(true);
  await expect(chat.getByText(/^Sin conexión/).first()).toBeVisible();
  await cameraVisibility(page, true);
  await chat.locator('input[capture="environment"]').setInputFiles({ ...photo, buffer: Buffer.alloc(3 * 1024 * 1024 + 1) });
  await cameraVisibility(page, false);
  await expect(chat.getByText(/No pudimos guardar el archivo. Guardá la foto/)).toBeVisible();
  await expect(chat.getByText(name)).not.toBeVisible();
  await expect(chat.getByText(/Original guardado en este dispositivo/)).not.toBeVisible();
  await context.setOffline(false);
  await expect(chat.getByRole("button", { name: "Sacar foto" })).toBeVisible({ timeout: 30_000 });
});

test("if local persistence fails the capture offers a verified download and never promises recovery", async ({ page, context }) => {
  await login(page);
  await context.route("**/api/documents/invoice-capture-key", route => route.fulfill({ status: 503, json: {} }));
  await context.route(preview, route => route.abort("connectionfailed"));
  await page.goto(invoice);
  const dialog = dialogFor(page);
  await dialog.getByRole("button", { name: /Desde un comprobante/ }).click({ timeout: 60_000 });
  await expect(dialog.getByRole("button", { name: "Reintentar acceso" })).toBeVisible();
  await dialog.locator('input[capture="environment"]').setInputFiles(photo);
  await expect(dialog.getByText(/Sin copia automática/)).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Descargar copia" })).toHaveAttribute("download", name);
  await expect(dialog.getByText(/Podés cerrar/)).toHaveCount(0);
  await dialog.getByLabel("Elegir copia guardada").setInputFiles({ ...photo, buffer: Buffer.alloc(photo.buffer.length) });
  await expect(dialog.getByText("La copia es distinta.", { exact: false })).toBeVisible();
  await dialog.getByLabel("Elegir copia guardada").setInputFiles(photo);
  await expect(dialog.getByText(/Copia verificada/)).toBeVisible();
  await expect(dialog.getByText(/Mantené esta ventana abierta/)).toHaveCount(0);
});
