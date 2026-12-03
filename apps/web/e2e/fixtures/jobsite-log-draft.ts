import type { Browser, Page, TestInfo } from "@playwright/test";
import { expect } from "@playwright/test";

export const logbook = "/proyectos/a0000010-0000-4000-8000-000000000010/libro-obra";

export async function signInAs(page: Page, email: string) {
  await page.goto("/login");
  await page.getByRole("textbox", { name: "Email", exact: true }).fill(email);
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 90_000 });
}

/** Enter the two reviewed rows through the normal form and locate the saved ID as a second operator. */
export async function saveAndVerifyJobsiteDraft({ page, browser, baseURL, testInfo, title, date, dateHeading, reviewedNarrative, tasks }: {
  page: Page; browser: Browser; baseURL: string | undefined; testInfo: TestInfo; title: string; date: string;
  dateHeading: string; reviewedNarrative: string; tasks: { wbs: string; description: string; quantity: string }[];
}) {
  const progress = page.locator("section").filter({ has: page.getByRole("heading", { name: "Avance de obra", exact: true }) });
  for (const [index, task] of tasks.entries()) {
    await progress.getByRole("button", { name: "+ Agregar fila", exact: true }).click();
    await progress.getByRole("combobox", { name: "Partida EDT *", exact: true }).nth(index).click();
    await page.getByRole("option").filter({ hasText: task.wbs }).click();
    await progress.getByRole("textbox", { name: "Descripción", exact: true }).nth(index).fill(task.description);
    await progress.getByRole("textbox", { name: /^Cantidad \*/ }).nth(index).fill(task.quantity);
  }
  await page.getByRole("button", { name: "Crear parte", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(logbook + "/[0-9a-f-]{36}$"), { timeout: 90_000 });
  const draftUrl = new URL(page.url());
  await page.reload();
  const foremanHeading = page.getByRole("heading", { level: 1, name: dateHeading, exact: true });
  await expect(foremanHeading.locator("..").getByText("Borrador", { exact: true })).toBeVisible();
  await expect(page.getByText(reviewedNarrative, { exact: true }).and(page.locator(":visible"))).toBeVisible();
  await testInfo.attach("borrador-del-capataz", { body: await page.screenshot(), contentType: "image/png" });

  const managerContext = await browser.newContext({
    baseURL, viewport: page.viewportSize(), isMobile: testInfo.project.use.isMobile, hasTouch: testInfo.project.use.hasTouch,
  });
  try {
    const manager = await managerContext.newPage();
    await signInAs(manager, "docs-pm@bloqer.demo");
    await manager.goto(logbook);
    await manager.getByRole("combobox", { name: "Estado", exact: true }).click();
    await manager.getByRole("option", { name: "Borrador", exact: true }).click();
    const from = manager.getByLabel("Desde", { exact: true }).and(manager.locator(":visible"));
    const to = manager.getByLabel("Hasta", { exact: true }).and(manager.locator(":visible"));
    await from.fill(date); await to.fill(date);
    await expect(from).toHaveValue(date); await expect(to).toHaveValue(date);
    await manager.getByRole("button", { name: "Aplicar", exact: true }).click();
    await expect(manager).toHaveURL(url => url.pathname === logbook && url.searchParams.get("dateFrom") === date &&
      url.searchParams.get("dateTo") === date && url.searchParams.get("status") === "DRAFT");
    const entry = manager.getByRole("link").filter({ hasText: title });
    await expect(entry).toHaveCount(1);
    await expect(entry).toHaveAttribute("href", draftUrl.pathname);
    await entry.click();
    await expect(manager).toHaveURL(draftUrl.href);
    const heading = manager.getByRole("heading", { level: 1, name: dateHeading, exact: true });
    await expect(heading.locator("..").getByText("Borrador", { exact: true })).toBeVisible();
    await expect(manager.getByText(/Creado por Capataz de prueba/).and(manager.locator(":visible"))).toBeVisible();
    await expect(manager.getByText(reviewedNarrative, { exact: true }).and(manager.locator(":visible"))).toBeVisible();
    await expect(manager.getByRole("button", { name: "Enviar a revisión", exact: true })).toBeVisible();
    await testInfo.attach("fecha-y-estado-del-jefe", { body: await manager.screenshot(), contentType: "image/png" });
    for (const task of tasks) {
      const description = manager.getByText(task.description, { exact: true });
      const row = manager.getByRole("row").or(manager.getByRole("listitem")).filter({ has: description });
      await expect(row).toHaveCount(1);
      await expect(row.getByText(task.wbs, { exact: true })).toBeVisible();
      await expect(row).toContainText(`${task.quantity},00 m3`);
      await row.evaluate(element => element.scrollIntoView({ block: "center", behavior: "instant" }));
      await testInfo.attach(task.description, { body: await row.screenshot(), contentType: "image/png" });
    }
    const id = draftUrl.pathname.split("/").pop();
    await testInfo.attach("parte-verificado", {
      body: JSON.stringify({ id, title, date, status: "DRAFT", reviewedNarrative, tasks }), contentType: "application/json",
    });
    console.info(`Piloto parte diario · ${testInfo.project.name} · ${id} · ${date} · ${tasks.length} tareas`);
    return id!;
  } finally {
    await managerContext.close();
  }
}
