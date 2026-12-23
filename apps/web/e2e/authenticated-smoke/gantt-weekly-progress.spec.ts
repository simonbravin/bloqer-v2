import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import * as XLSX from "xlsx";
import { logbook, signInAs } from "../fixtures/jobsite-log-draft";
import { expect, test } from "./fixtures";

const project = logbook.slice(0, -"/libro-obra".length);
const budget = "a0000030-0000-4000-8000-000000000030";
const taskName = "Tendido sanitario semanal R-002";
const dateFrom = "2026-09-07";
const dateTo = "2026-09-11";
const reportPath = project + "/reportes/avances";
const scope = { dateFrom, dateTo, currency: "ARS", budgetId: budget };

async function prepareTask(manager: Page) {
  await manager.goto(reportPath + "?" + new URLSearchParams(scope));
  const detail = manager.locator("#partidas:visible");
  await expect(detail).toBeVisible();
  if (await detail.getByRole("link", { name: "Ver tarea · " + taskName, exact: true }).count())
    return;

  await manager.goto(project + "/cronograma?budgetId=" + budget);
  await manager.getByRole("button", { name: "+ Tarea / hito", exact: true }).click();
  const dialog = manager.getByRole("dialog", { name: "Nueva tarea o hito" });
  await dialog.getByLabel("Nombre", { exact: true }).fill(taskName);
  await dialog.getByLabel("Inicio", { exact: true }).fill(dateFrom);
  await dialog.getByLabel("Fin", { exact: true }).fill("2026-09-15");
  await dialog.getByRole("combobox", { name: "Partida EDT (opcional)" }).click();
  await manager.getByRole("option").filter({ hasText: "02.01" }).click();
  await dialog.getByRole("button", { name: "Crear", exact: true }).click();
  await expect(dialog).toBeHidden();
}

async function confirmLifecycle(page: Page, trigger: string, action: string) {
  await page.getByRole("button", { name: trigger, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: /Ciclo de vida del parte/ });
  await dialog.getByRole("button", { name: action, exact: true }).click();
  await dialog.getByRole("button", { name: "Confirmar", exact: true }).click();
  await expect(dialog).toBeHidden();
}

async function approvedMeasurement(foreman: Page, manager: Page, date: string, quantity: string) {
  const title = "Avance sanitario R-002 · " + date;
  await foreman.goto(logbook + "?" + new URLSearchParams({ dateFrom: date, dateTo: date }));
  await expect(foreman.getByRole("heading", { name: "Libro de obra", exact: true })).toBeVisible();
  const existing = foreman.getByRole("link", { name: title, exact: true });
  if (await existing.count()) {
    await existing.first().click();
  } else {
    await foreman.goto(logbook + "/nuevo");
    const titleInput = foreman.getByLabel("Título", { exact: true });
    await expect(titleInput).toBeVisible();
    await titleInput.fill(title);
    await foreman.getByLabel("Fecha *", { exact: true }).fill(date);
    const progress = foreman
      .locator("section")
      .filter({ has: foreman.getByRole("heading", { name: "Avance de obra", exact: true }) });
    await progress.getByRole("button", { name: "+ Agregar fila", exact: true }).click();
    await progress.getByRole("combobox", { name: "Partida EDT *", exact: true }).click();
    await foreman.getByRole("option").filter({ hasText: "02.01" }).click();
    await progress.getByRole("textbox", { name: /^Cantidad \*/ }).fill(quantity);
    await progress
      .getByRole("textbox", { name: "Descripción", exact: true })
      .fill("Tendido de cañería sanitaria");
    await foreman.getByRole("button", { name: "Crear parte", exact: true }).click();
  }
  await expect(foreman).toHaveURL(new RegExp(logbook + "/[0-9a-f-]{36}$"));
  const partPath = new URL(foreman.url()).pathname;
  const submit = foreman.getByRole("button", { name: "Enviar a revisión", exact: true });
  if (await submit.isVisible())
    await confirmLifecycle(foreman, "Enviar a revisión", "Enviar a revisión");
  await manager.goto(partPath);
  const approve = manager.getByRole("button", { name: "Pendiente de aprobación", exact: true });
  if (await approve.isVisible())
    await confirmLifecycle(manager, "Pendiente de aprobación", "Aprobar parte");
  await expect(manager.getByText("Aprobado", { exact: true }).first()).toBeVisible();
  return partPath;
}

function assertScope(url: URL) {
  for (const [key, value] of Object.entries(scope)) expect(url.searchParams.get(key)).toBe(value);
}

test("the weekly cut reconciles an approved log, its Gantt task and the downloaded R-002 workbook", async ({
  page: manager,
  browser,
  baseURL,
}, info) => {
  test.setTimeout(150_000);
  // Only the desktop planner can create a task. The field team records and
  // reviews progress at the project's actual viewport, including the export.
  const planner = info.project.name === "desktop" ? manager : await browser.newPage({
    baseURL, viewport: { width: 1280, height: 900 }, isMobile: false, hasTouch: false,
  });
  try {
    await signInAs(planner, "docs-pm@bloqer.demo");
    await prepareTask(planner);
  } finally {
    if (planner !== manager) await planner.close();
  }
  if (planner !== manager) await signInAs(manager, "docs-pm@bloqer.demo");
  const field = await browser.newContext({ baseURL, viewport: manager.viewportSize() });
  const foreman = await field.newPage();
  try {
    await signInAs(foreman, "foreman-ci@example.invalid");
    await approvedMeasurement(foreman, manager, "2026-09-10", "50");
    await approvedMeasurement(foreman, manager, "2026-09-14", "20");
  } finally {
    await field.close();
  }

  await manager.goto(project + "/cronograma?budgetId=" + budget);
  await manager.getByRole("link", { name: "Reporte de avances", exact: true }).click();
  await expect(manager).toHaveURL(/reportes\/avances\?.*dateFrom=/);
  await manager.getByLabel("Movimientos desde", { exact: true }).fill(dateFrom);
  await manager.getByLabel("Fecha de corte", { exact: true }).fill(dateTo);
  await manager.getByRole("button", { name: "Aplicar", exact: true }).click();
  await expect(manager).toHaveURL((url) => url.searchParams.get("dateTo") === dateTo);
  await manager.getByRole("checkbox", { name: "Debajo del plan" }).check();
  // The same task is rendered as a card below the large-screen breakpoint.
  const row = manager.locator("#partidas:visible").locator("tbody tr:visible, article:visible").filter({ hasText: taskName });
  await expect(row).toContainText("50%");
  await expect(row).toContainText("25%");
  await expect(row).toContainText("-25 pp");
  await row.getByRole("link", { name: "Ver tarea · " + taskName }).click();
  const card = manager.getByRole("region", { name: "Avance de la tarea al corte" });
  await expect(card).toBeVisible();
  await expect(card).toContainText("50%");
  await expect(card).toContainText("25%");
  await expect(card).toContainText("-25 pp");
  const taskUrl = new URL(manager.url());
  assertScope(taskUrl);
  expect(taskUrl.searchParams.get("itemId")).toBeTruthy();
  const ganttCoverage = await manager
    .locator('section[aria-label="Corte del reporte"]:visible')
    .innerText();
  await card.getByRole("link", { name: "Volver al reporte del corte" }).click();
  await expect(manager).toHaveURL(/reportes\/avances/);
  assertScope(new URL(manager.url()));

  await manager.getByRole("button", { name: "Exportar", exact: true }).click();
  const downloading = manager.waitForEvent("download");
  await manager.getByRole("menuitem", { name: "Excel", exact: true }).click();
  const file = info.outputPath("R-002-demo-2026-09-11.xlsx");
  await (await downloading).saveAs(file);
  const wb = XLSX.read(await readFile(file), { type: "buffer" });
  const cells = (name: string) =>
    XLSX.utils.sheet_to_json<string[]>(wb.Sheets[name]!, { header: 1, raw: false, defval: "" });
  const summary = cells("Resumen");
  const metric = (label: string) => summary.find((line) => line[0] === label)?.[1];
  expect(metric("Acumulado hasta")).toBe(dateTo);
  expect(metric("Movimientos desde")).toBe(dateFrom);
  expect(metric("Moneda")).toBe("ARS");
  const coverage = Number(metric("Cobertura física ponderada"));
  expect(coverage).toBeGreaterThan(0);
  expect(coverage).toBeLessThan(100);
  const displayedRate = (value: number) =>
    value.toLocaleString("es-AR", { maximumFractionDigits: 2 }) + "%";
  const planCoverage = displayedRate(Number(metric("Cobertura del plan")));
  const measured = summary.find((line) => line[0] === "Partidas con medición válida")!;
  const measurementLabel = `Cobertura ${displayedRate(coverage)} · ${measured[1]} ${measured[2]} partidas`;
  await expect(manager.getByText(measurementLabel, { exact: true })).toBeVisible();
  await expect(manager.getByText("Cobertura " + planCoverage, { exact: true })).toBeVisible();
  expect(ganttCoverage).toContain("Cobertura del plan " + planCoverage);
  expect(ganttCoverage).toContain("Cobertura física " + displayedRate(coverage));
  const lines = cells("Partidas");
  const headers = lines.find((line) => line[0] === "EDT")!;
  const part = lines.find((line) => line[0] === "02.01")!;
  const value = (column: string) => part[headers.indexOf(column)];
  expect(value("Tarea vinculada")).toBe(taskName);
  expect(Number(value("Cantidad ejecutada"))).toBe(50);
  expect(value("Plan vigente (%)")).toBe("50.0000%");
  expect(value("Físico (%)")).toBe("25.0000%");
  expect(Number(value("Desvío físico menos plan (pp)"))).toBe(-25);
  await info.attach("Excel semanal", {
    path: file,
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });

  await manager.getByLabel("Fecha de corte", { exact: true }).fill("2026-09-14");
  await manager.getByRole("button", { name: "Aplicar", exact: true }).click();
  await expect(row).toContainText("35%");

  await manager.setViewportSize({ width: 390, height: 844 });
  await manager.goto(taskUrl.toString());
  const mobileTask = manager.getByRole("region", { name: "Avance de la tarea al corte" });
  await expect(mobileTask).toContainText("-25 pp");
  await mobileTask.getByRole("link", { name: "Volver al reporte del corte" }).click();
  await expect(manager).toHaveURL(/reportes\/avances/);
  assertScope(new URL(manager.url()));
});
