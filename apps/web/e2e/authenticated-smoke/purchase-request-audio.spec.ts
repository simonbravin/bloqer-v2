import { expect, test, type Page } from "@playwright/test";

const projectId = "a0000010-0000-4000-8000-000000000010";
const path = `/proyectos/${projectId}/solicitudes-compra/nueva`;
const endpoint = "/api/ai/purchase-request-audio";

async function signIn(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 30_000 });
}

test("foreman reviews the audio proposal and the project manager opens the same saved draft", async ({ page, browser, baseURL }, testInfo) => {
  await signIn(page, "foreman-ci@example.invalid");
  const description = `Separadores de armadura · ${testInfo.project.name}`;
  const wbs = "01.02 — Hormigón de fundación";
  let transcriptions = 0, proposals = 0;
  // Only AI is intercepted. The existing action, session and disposable SQL are real.
  await page.route(`**${endpoint}`, async (route) => {
    const req = route.request();
    if (req.method() === "GET") return route.fulfill({ json: { enabled: true } });
    if (req.headers()["content-type"]?.startsWith("multipart/form-data")) {
      transcriptions++;
      expect(req.postData()).toContain(projectId);
      return route.fulfill({ json: { transcript: "Necesito material el viernes" } });
    }
    proposals++;
    expect(req.postDataJSON()).toEqual({ projectId, transcript: "Necesito dos unidades de material el viernes" });
    return route.fulfill({ json: { proposal: { neededByDate: null, observations: "Confirmar fecha del viernes", lines: [{ description, quantity: "2", unit: null }] } } });
  });
  await page.goto(path);
  await page.getByRole("button", { name: "Dictar solicitud", exact: true }).click();
  await page.getByLabel("Audio del pedido", { exact: true }).setInputFiles({ name: "pedido.wav", mimeType: "audio/wav", buffer: Buffer.from("RIFFxxxxWAVEfixture") });
  await page.getByRole("button", { name: "Transcribir audio", exact: true }).click();
  const transcript = page.getByLabel("Revisá el texto del pedido", { exact: true });
  await expect(transcript).toHaveValue("Necesito material el viernes");
  await transcript.fill("Necesito dos unidades de material el viernes");
  const prepare = page.getByRole("button", { name: "Preparar renglones", exact: true });
  await expect(prepare).toBeDisabled();
  await page.getByRole("checkbox", { name: "Revisé el texto: refleja mi pedido.", exact: true }).check();
  await prepare.click();
  await expect(page.getByText(/Unidad pendiente/)).toBeVisible();
  await page.getByRole("button", { name: "Usar propuesta y completar", exact: true }).click();
  const save = page.getByRole("button", { name: "Guardar borrador", exact: true });
  await expect(save).toBeDisabled();
  const wbsSelector = page.getByRole("combobox", { name: "Partida del presupuesto (EDT)", exact: true });
  await wbsSelector.click();
  await page.getByRole("option", { name: /01\.02 — Hormigón de fundación/ }).click();
  await expect(page.getByLabel("Descripción / material", { exact: true })).toHaveValue(description);
  await page.getByLabel("Unidad", { exact: true }).click();
  await page.getByRole("option", { name: "Unidad", exact: true }).click();
  // The label includes its required marker; keep matching the semantic label.
  await page.getByLabel(/^Fecha requerida/).fill("2026-12-04");
  const review = page.getByRole("checkbox", { name: /Revisé la partida, los renglones/ });
  await review.check();
  await expect(save).toBeEnabled();
  const quantity = page.getByLabel("Cantidad", { exact: true });
  await quantity.focus();
  await expect(quantity).toHaveValue("2,0000");
  await quantity.fill("3");
  await quantity.blur();
  await expect(quantity).toHaveValue("3,00");
  await expect(review).not.toBeChecked();
  await expect(save).toBeDisabled();
  await review.check();
  await save.click();
  await expect(page).toHaveURL(new RegExp(`/proyectos/${projectId}/solicitudes-compra/[0-9a-f-]{36}$`), { timeout: 30_000 });
  const draftUrl = page.url();
  await page.reload();
  await expect(page).toHaveURL(draftUrl);
  const heading = page.getByRole("heading", { level: 1, name: /^SC-\d+$/ });
  await expect(heading).toBeVisible();
  const code = (await heading.innerText()).trim();
  // The detail keeps both the mobile card and desktop table in the DOM.
  // Assert one visible row, rather than counting the intentionally hidden layout.
  const persistedLine = page.getByText(description, { exact: true }).and(page.locator(":visible"));
  await expect(persistedLine).toHaveCount(1);
  await expect(persistedLine).toBeVisible();
  await expect(page.getByRole("button", { name: "Enviar solicitud", exact: true })).toBeVisible();
  expect(transcriptions).toBe(1); expect(proposals).toBe(1);
  const layout = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth }));
  expect(layout.scroll).toBeLessThanOrEqual(layout.width + 1);
  await testInfo.attach("reviewed-purchase-request-draft", { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
  const edit = page.getByRole("link", { name: "Editar", exact: true });
  await expect(edit).toHaveAttribute("href", `${new URL(draftUrl).pathname}/editar`);
  await edit.click();
  await expect(page).toHaveURL(`${draftUrl}/editar`);
  await expect(wbsSelector).toContainText(wbs);

  const managerContext = await browser.newContext({
    baseURL, viewport: page.viewportSize(), isMobile: testInfo.project.use.isMobile, hasTouch: testInfo.project.use.hasTouch,
  });
  try {
    const manager = await managerContext.newPage();
    await signIn(manager, "docs-pm@bloqer.demo");
    await manager.goto(`/proyectos/${projectId}/solicitudes-compra?status=DRAFT`);
    const search = manager.getByRole("textbox", { name: "Buscar solicitudes de compra", exact: true });
    await expect(search).toHaveCount(1);
    await search.fill(code);
    await expect(search).toHaveValue(code);
    const detail = manager.getByRole("link", { name: /^(Detalle|Ver solicitud)$/ });
    await expect(detail).toHaveCount(1);
    await expect(detail).toHaveAttribute("href", new URL(draftUrl).pathname);
    await detail.click();
    await expect(manager).toHaveURL(draftUrl);
    const title = manager.getByRole("heading", { level: 1, name: code, exact: true });
    await expect(title).toBeVisible();
    await expect(title.locator("..").getByText("Borrador", { exact: true })).toBeVisible();
    await expect(manager.getByText("Capataz de prueba", { exact: true }).and(manager.locator(":visible"))).toBeVisible();
    const line = manager.getByRole("row").filter({ has: manager.getByText(description, { exact: true }) })
      .or(manager.getByRole("article", { name: description, exact: true }));
    await expect(line).toHaveCount(1);
    const savedWbs = line.getByText(wbs, { exact: true });
    await expect(savedWbs).toBeVisible();
    await expect(line).toContainText(/3,00\s*un/);
    await expect(manager.getByRole("button", { name: "Enviar solicitud", exact: true })).toBeVisible();
    await testInfo.attach("jefe-de-obra-borrador", { body: await manager.screenshot({ fullPage: true }), contentType: "image/png" });
    await line.evaluate(element => element.scrollIntoView({ block: "center", behavior: "instant" }));
    await expect(savedWbs).toBeInViewport();
    await testInfo.attach("renglon-verificado", { body: await line.screenshot(), contentType: "image/png" });
    const evidence = { code, id: new URL(draftUrl).pathname.split("/").pop(), status: "DRAFT", wbs, quantity: 3, unit: "un" };
    await testInfo.attach("solicitud-verificada", { body: JSON.stringify(evidence), contentType: "application/json" });
    console.info(`Piloto Obra e IA · ${testInfo.project.name} · ${code} · ${evidence.id}`);
  } finally {
    await managerContext.close();
  }
});

test("disabled audio preserves manual creation and denies provider access", async ({ page }) => {
  await signIn(page, "foreman-ci@example.invalid");
  const capability = await page.request.get(endpoint);
  expect(capability.status()).toBe(200);
  expect(await capability.json()).toEqual({ enabled: false });
  expect((await page.request.post(endpoint)).status()).toBe(503);
  await page.goto(path);
  await expect(page.getByRole("button", { name: "Dictar solicitud", exact: true })).toHaveCount(0);
  // Wait for streamed SSR markup to settle without accepting duplicate controls.
  await expect(page.locator("#pr-wbs")).toHaveCount(1);
  await expect(page.locator("#pr-wbs")).toBeVisible();
});
