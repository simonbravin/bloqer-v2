import { randomUUID } from "node:crypto";
import type { Locator, Page, TestInfo } from "@playwright/test";
import { signInAs } from "../fixtures/jobsite-log-draft";
import { expect, test } from "./fixtures";

const project = "/proyectos/a0000010-0000-4000-8000-000000000010";
const inbox = project + "/consultas-tecnicas";
const mutationResult = { timeout: 75_000 };

function dueAfterThreeDays(instant: Date) {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" }).format(instant);
  const date = new Date(today + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + 3);
  return date.toISOString().slice(0, 10);
}

async function attachCapture(surface: Locator, info: TestInfo, name: string) {
  const path = info.outputPath(name + ".png");
  await surface.screenshot({ path, animations: "disabled" });
  await info.attach(name, { path, contentType: "image/png" });
}

async function capture(page: Page, info: TestInfo, name: string) {
  const surface = page.locator(".shell-page").last();
  const fits = await surface.evaluate(el => el.scrollWidth <= el.clientWidth + 1 &&
    el.getBoundingClientRect().right <= window.innerWidth + 1);
  expect(fits).toBe(true);
  await attachCapture(surface, info, name);
}

test("el capataz envía una consulta y el jefe responde y cierra el mismo expediente", async ({ page, browser, baseURL }, info) => {
  test.setTimeout(320_000);
  const title = "Junta de cubierta " + randomUUID().slice(0, 8);
  const question = "¿Qué separación debemos dejar entre los paños del frente norte?";
  const answer = "Dejar una separación de 20 mm según el detalle de cubierta.";
  const managerContext = await browser.newContext({
    baseURL, viewport: page.viewportSize(), isMobile: info.project.use.isMobile, hasTouch: info.project.use.hasTouch,
  });
  try {
    const manager = await managerContext.newPage();
    await Promise.all([signInAs(page, "foreman-ci@example.invalid"), signInAs(manager, "docs-pm@bloqer.demo")]);
    await manager.goto(inbox);
    await manager.locator("summary").filter({ hasText: "Plazo de respuesta" }).click();
    const days = manager.getByLabel("Días corridos", { exact: true });
    if (await days.inputValue() !== "3") {
      await days.fill("3");
      await manager.getByRole("button", { name: "Guardar plazo" }).click();
      await expect(manager.getByText("Plazo guardado.", { exact: true })).toBeVisible(mutationResult);
    }
    await page.goto(inbox);
    await expect(page.getByRole("button", { name: "Guardar plazo" })).toHaveCount(0);
    await page.getByRole("link", { name: "Nueva consulta", exact: true }).click();
    await page.getByLabel("Asunto", { exact: true }).fill(title);
    await page.getByLabel("Pregunta", { exact: true }).fill(question);
    await page.getByLabel("Destinatario", { exact: true }).selectOption({ label: "Jefe de obra Demo" });
    await page.getByRole("button", { name: "Guardar borrador" }).click();
    await expect(page).toHaveURL(new RegExp(inbox + "/[0-9a-f-]{36}$"), { timeout: 90_000 });
    const detail = page.url();
    await expect(page.getByRole("heading", { level: 2, name: "Adjuntos", exact: true })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: /^Borrador$/ })).toBeVisible();
    await page.getByRole("button", { name: "Enviar consulta", exact: true }).click();
    const beforeSubmit = new Date();
    await page.getByRole("button", { name: "Confirmar envío", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: /^Enviada$/ })).toBeVisible(mutationResult);
    const due = await page.getByRole("group", { name: "Vencimiento" }).locator("time").getAttribute("datetime");
    expect([dueAfterThreeDays(beforeSubmit), dueAfterThreeDays(new Date())]).toContain(due);
    await page.getByRole("link", { name: "Volver a consultas" }).click();
    await page.getByRole("link", { name: "Salida", exact: true }).click();
    await expect(page.getByRole("link", { name: title, exact: true })).toBeVisible();

    await manager.getByRole("link", { name: "Agenda de vencimientos", exact: true }).click();
    await expect(manager.getByRole("link", { name: title, exact: true })).toBeVisible();
    const trays = manager.getByRole("navigation", { name: "Bandejas de consultas técnicas" });
    const entry = trays.getByRole("link", { name: "Entrada", exact: true });
    await entry.click();
    await expect(entry).toHaveAttribute("aria-current", "page");
    await expect(trays.locator('[aria-current="page"]')).toHaveCount(1);
    const incoming = manager.getByRole("link", { name: title, exact: true });
    await expect(incoming).toBeVisible();
    await capture(manager, info, "bandeja-de-entrada");
    await incoming.click();
    await expect(manager).toHaveURL(detail + "?vista=entrada", { timeout: 90_000 });
    await expect(manager.getByRole("link", { name: "Volver a consultas" })).toHaveAttribute("href", inbox + "?vista=entrada");
    await expect(manager.getByRole("main").getByText(question, { exact: true })).toBeVisible();
    await manager.getByRole("button", { name: "Cerrar sin respuesta", exact: true }).click();
    await expect(manager.getByRole("button", { name: "Confirmar cierre" })).toBeDisabled();
    await manager.getByRole("dialog").getByRole("button", { name: "Volver", exact: true }).click();
    await manager.getByLabel("Respuesta", { exact: true }).fill(answer);
    await manager.getByRole("button", { name: "Registrar respuesta", exact: true }).click();
    await expect(manager.getByRole("status").filter({ hasText: /^Respondida$/ })).toBeVisible(mutationResult);
    await manager.getByRole("button", { name: "Cerrar consulta", exact: true }).click();
    await manager.getByRole("button", { name: "Confirmar cierre", exact: true }).click();
    await expect(manager.getByRole("status").filter({ hasText: /^Cerrada$/ })).toBeVisible(mutationResult);
    await page.goto(detail);
    const closedInquiry = page.getByRole("main");
    await expect(closedInquiry.getByRole("heading", { level: 1, name: title, exact: true })).toBeVisible();
    await expect(closedInquiry.getByRole("status").filter({ hasText: /^Cerrada$/ })).toBeVisible(mutationResult);
    await expect(closedInquiry.getByText(answer, { exact: true })).toBeVisible();
    await expect(closedInquiry.getByRole("group", { name: "Vencimiento" }).locator("time")).toHaveAttribute("datetime", due!);
    const history = closedInquiry.getByRole("region", { name: "Historial" });
    await expect(history.getByText("Respuesta registrada", { exact: true })).toBeVisible();
    await expect(history.getByText("Consulta técnica cerrada", { exact: true })).toBeVisible();
    const exportLink = history.getByRole("link", { name: "Exportar historial" });
    const download = await exportLink.getAttribute("href");
    const csv = await page.request.get(download!);
    expect(csv.status()).toBe(200);
    expect(csv.headers()["content-type"]).toContain("text/csv");
    const report = await csv.text();
    expect(report).toContain(title);
    expect(report).toContain(answer);
    await capture(page, info, "consulta-cerrada");
    await history.scrollIntoViewIfNeeded();
    const closedEvent = history.getByRole("listitem").filter({ hasText: "Consulta técnica cerrada" });
    await expect(closedEvent.getByText(/Jefe de obra Demo/)).toBeInViewport();
    await expect(exportLink).toBeInViewport();
    await exportLink.click({ trial: true });
    await attachCapture(history, info, "historial-cerrado");
  } finally { await managerContext.close(); }
});
