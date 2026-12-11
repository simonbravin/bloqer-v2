import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import type { Locator, Page, TestInfo } from "@playwright/test";
import { confirm, createActiveDemoContract, pdf, upload, verifyOriginal } from "../fixtures/client-contract";
import { withIntakeOriginal } from "../fixtures/intake-original";
import { signInAs } from "../fixtures/jobsite-log-draft";
import { expect, test } from "./fixtures";

const project = "/proyectos/a0000010-0000-4000-8000-000000000010";
const orders = project + "/ordenes-cambio";
const inquiries = project + "/consultas-tecnicas";
const active = { timeout: 75_000 };

async function saveRfi(owner: Page, manager: Page, subject: string) {
  await owner.goto(inquiries);
  await owner.locator("summary").filter({ hasText: "Plazo de respuesta" }).click();
  const days = owner.getByLabel("Días corridos", { exact: true });
  if ((await days.inputValue()) === "") {
    await days.fill("3");
    await owner.getByRole("button", { name: "Guardar plazo", exact: true }).click();
    await expect(owner.getByText("Plazo guardado.", { exact: true })).toBeVisible(active);
  }
  await owner.getByRole("link", { name: "Nueva consulta", exact: true }).click();
  await expect(owner).toHaveURL(url => url.pathname === inquiries + "/nueva", active);
  await owner.getByLabel("Asunto", { exact: true }).fill(subject);
  await owner.getByLabel("Pregunta", { exact: true }).fill("¿Qué partidas cambian con el replanteo de la fundación norte?");
  await owner.getByRole("combobox", { name: "Destinatario", exact: true }).selectOption({ label: "Jefe de obra Demo" });
  await owner.getByRole("button", { name: "Guardar borrador", exact: true }).click();
  await expect(owner).toHaveURL(new RegExp(inquiries + "/[0-9a-f-]{36}$"), active);
  const source = new URL(owner.url()).pathname;
  await expect(owner.getByRole("link", { name: "Preparar orden de cambio", exact: true })).toHaveCount(0);
  await owner.getByRole("button", { name: "Enviar consulta", exact: true }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "Confirmar envío", exact: true }).click();
  await expect(owner.getByRole("status").filter({ hasText: /^Enviada$/ })).toBeVisible(active);
  await manager.goto(source);
  await manager.getByLabel("Respuesta", { exact: true }).fill("La excavación aumenta 2,50 m3 y el hormigón de fundación disminuye 0,25 m3. Preparar el cambio.");
  await manager.getByRole("button", { name: "Registrar respuesta", exact: true }).click();
  await expect(manager.getByRole("status").filter({ hasText: /^Respondida$/ })).toBeVisible(active);
  return source;
}

async function capture(page: Page, section: Locator, info: TestInfo, name: string) {
  await section.scrollIntoViewIfNeeded();
  const shell = page.locator(".shell-page").last();
  expect(await shell.evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1)).toBe(true);
  const path = info.outputPath(name + ".png");
  await section.screenshot({ path, animations: "disabled" });
  await info.attach(name, { path, contentType: "image/png" });
}

test("la consulta origina una orden aprobada y el jefe conserva la trazabilidad hasta la adenda firmada", async ({ page, context, browser, baseURL }, info) => {
  test.skip(info.project.name !== "desktop", "El mismo expediente se verifica a cuatro anchos en una única corrida.");
  test.setTimeout(360_000);
  const suffix = randomUUID().slice(0, 8);
  const subject = "Replanteo de fundación norte " + suffix;
  const description = "Ajustar excavación y hormigón del frente norte " + suffix;
  const reason = "Alcance pactado para la fundación norte " + suffix;
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());
  const schedule = { start: today.slice(0, 4) + "-01-01", end: today.slice(0, 4) + "-12-31" };
  const originalName = "contrato-frente-norte-demo.pdf";
  const adendaName = "adenda-frente-norte-demo.pdf";
  const original = await pdf(page, info, originalName, "Contrato de obra del frente norte", ["Monto pactado: ARS 12.000.000,00."]);
  const amendment = await pdf(page, info, adendaName, "Adenda por replanteo de fundación", [reason, "Variación pactada: ARS 9.350,41.", "Monto resultante: ARS 12.009.350,41."]);
  const ownerContext = await browser.newContext({ baseURL, viewport: page.viewportSize() });
  const owner = await ownerContext.newPage();
  try {
    await withIntakeOriginal([context, ownerContext], baseURL!, info.outputPath("original-almacenado.pdf"), async () => {
      await Promise.all([signInAs(page, "docs-pm@bloqer.demo"), signInAs(owner, process.env.E2E_USER_EMAIL!)]);
      const { contractId, detailUrl } = await createActiveDemoContract(page, owner, project + "/contratos", originalName, original, schedule);
      const rfiPath = await saveRfi(owner, page, subject);
      await page.getByRole("link", { name: "Preparar orden de cambio", exact: true }).click();
      await expect(page).toHaveURL(url => url.pathname === orders + "/nueva" && url.searchParams.get("consulta") === rfiPath.split("/").pop(), active);
      const draft = page.getByRole("group", { name: "Datos de la orden de cambio", exact: true });
      await expect(draft.getByText(subject, { exact: true })).toBeVisible();
      await page.getByLabel("Descripción del cambio", { exact: true }).fill(description);
      await page.getByLabel("Impacto del cambio", { exact: true }).selectOption("contractual");
      await page.getByLabel("Contrato de la obra", { exact: true }).selectOption(contractId);
      await page.getByLabel("Moneda de la estimación", { exact: true }).selectOption("ARS");
      const excavation = page.getByRole("group", { name: "Partida 1", exact: true });
      await excavation.getByLabel("Partida del presupuesto", { exact: true }).selectOption("a0000050-0000-4000-8000-000000000050");
      await excavation.getByLabel("Variación de cantidad", { exact: true }).fill("2,50");
      const excavationCost = excavation.getByLabel("Costo unitario estimado", { exact: true });
      await expect(excavationCost).toHaveValue("2.800,00");
      await excavationCost.focus();
      await excavationCost.press("ControlOrMeta+a");
      await excavationCost.pressSequentially("2800,05");
      await excavationCost.press("Tab");
      await expect(excavationCost).toHaveValue("2.800,05");
      await page.getByRole("button", { name: "Agregar partida", exact: true }).click();
      const concrete = page.getByRole("group", { name: "Partida 2", exact: true });
      await concrete.getByLabel("Partida del presupuesto", { exact: true }).selectOption("a0000051-0000-4000-8000-000000000051");
      await concrete.getByLabel("Variación de cantidad", { exact: true }).fill("-0,25");
      const concreteCost = concrete.getByLabel("Costo unitario estimado", { exact: true });
      await expect(concreteCost).toHaveValue("95.000,00");
      await concreteCost.fill("1000,10");
      await concreteCost.press("Tab");
      await expect(concreteCost).toHaveValue("1.000,10");
      await page.getByRole("button", { name: "Guardar borrador", exact: true }).click();
      await expect(page).toHaveURL(new RegExp(orders + "/[0-9a-f-]{36}$"), active);
      const orderPath = new URL(page.url()).pathname;
      const source = page.getByRole("group", { name: "Consulta técnica de origen", exact: true }).getByRole("link", { name: subject, exact: true });
      await expect(source).toHaveAttribute("href", rfiPath);
      const lines = page.getByRole("region", { name: "Partidas y estimación", exact: true });
      const excavationDetail = lines.getByRole("listitem").filter({ hasText: "Excavación y movimiento de suelos" });
      const concreteDetail = lines.getByRole("listitem").filter({ hasText: "Hormigón de fundación" });
      await expect(excavationDetail.getByRole("group", { name: "Cantidad base", exact: true })).toContainText("120,00 m3");
      await expect(excavationDetail.getByRole("group", { name: "Cantidad resultante", exact: true })).toContainText("122,50 m3");
      await expect(concreteDetail.getByRole("group", { name: "Cantidad resultante", exact: true })).toContainText("79,75 m3");
      await expect(excavationDetail.getByRole("group", { name: "Variación de costo", exact: true })).toContainText("7.000,13");
      await expect(concreteDetail.getByRole("group", { name: "Variación de costo", exact: true })).toContainText("250,03");
      await expect(lines).toContainText("6.750,10");
      await source.click();
      await page.getByRole("region", { name: "Órdenes de cambio vinculadas" }).getByRole("link", { name: description, exact: true }).click();
      const actions = page.getByRole("region", { name: "Acciones de la orden" });
      await confirm(page, actions, "Enviar a aprobación", "Confirmar envío");
      await expect(page.getByRole("status").filter({ hasText: /^Pendiente de aprobación$/ })).toBeVisible(active);
      await expect(actions.getByRole("button", { name: "Aprobar orden", exact: true })).toHaveCount(0);
      await owner.goto(orders);
      const pending = owner.getByRole("link", { name: "Pendientes de aprobación", exact: true });
      await pending.click();
      // The same order is already clickable in Todas while the new tray is loading.
      await expect(pending).toHaveAttribute("aria-current", "page", active);
      const pendingOrder = owner.getByRole("link", { name: description, exact: true });
      await expect(pendingOrder).toHaveAttribute("href", orderPath + "?vista=pendientes", active);
      await pendingOrder.click();
      await expect(owner).toHaveURL(url => url.pathname === orderPath && url.searchParams.get("vista") === "pendientes", active);
      await expect(owner.getByRole("link", { name: "Volver a órdenes de cambio" })).toHaveAttribute("href", orders + "?vista=pendientes");
      await confirm(owner, owner.getByRole("region", { name: "Acciones de la orden" }), "Aprobar orden", "Confirmar aprobación");
      await expect(owner.getByRole("status").filter({ hasText: /^Aprobada$/ })).toBeVisible(active);
      await page.goto(orderPath);
      await expect(page.getByRole("button", { name: "Registrar aplicación", exact: true })).toHaveCount(0);
      await page.getByRole("region", { name: "Adendas vinculadas" }).getByRole("link", { name: "Preparar adenda" }).click();
      await expect(page).toHaveURL(url => url.pathname === new URL(detailUrl).pathname + "/adendas/nueva" &&
        url.searchParams.get("ordenCambio") === orderPath.split("/").pop(), active);
      await expect(page.getByRole("region", { name: "Orden de cambio de origen" }).getByRole("link")).toHaveAttribute("href", orderPath);
      const amount = page.getByLabel("Variación del monto (ARS)", { exact: true });
      await expect(amount).toHaveValue("");
      await page.getByLabel("Motivo de la adenda", { exact: true }).fill(reason);
      await amount.fill("9350,41");
      await page.getByLabel("Vigencia pactada", { exact: true }).fill(today);
      await page.getByRole("button", { name: "Guardar borrador", exact: true }).click();
      const proposal = page.getByRole("article").filter({ hasText: reason });
      await expect(proposal.getByRole("status").filter({ hasText: /^Borrador$/ })).toBeVisible(active);
      const addendumId = (await proposal.getAttribute("id"))!.slice("adenda-".length);
      expect(addendumId).toMatch(/^[0-9a-f-]{36}$/);
      const originLink = proposal.getByRole("group", { name: "Orden de cambio de origen", exact: true }).getByRole("link");
      await expect(originLink).toHaveAttribute("href", orderPath);
      const current = page.getByRole("region", { name: "Condiciones contractuales" }).getByRole("group", { name: "Monto vigente", exact: true });
      await expect(current).toContainText("12.000.000,00");
      await originLink.click();
      const linked = page.getByRole("region", { name: "Adendas vinculadas" });
      const linkedAddendum = linked.getByRole("link", { name: "Adenda " + addendumId.slice(-8).toUpperCase(), exact: true });
      await expect(linkedAddendum).toHaveAttribute("href", new URL(detailUrl).pathname + "#adenda-" + addendumId);
      await expect(linked).toContainText("Borrador");
      await confirm(page, actions, "Registrar aplicación", "Confirmar aplicación");
      await expect(page.getByRole("status").filter({ hasText: /^Aplicada$/ })).toBeVisible(active);
      await linkedAddendum.click();
      await expect(current).toContainText("12.000.000,00");
      await confirm(page, proposal, "Enviar a revisión", "Confirmar envío");
      await expect(proposal.getByRole("status").filter({ hasText: /^En revisión$/ })).toBeVisible(active);
      await owner.goto(detailUrl);
      const reviewed = owner.getByRole("article").filter({ hasText: reason });
      await confirm(owner, reviewed, "Aprobar adenda", "Confirmar aprobación");
      await expect(reviewed.getByRole("status").filter({ hasText: /^Aprobada$/ })).toBeVisible(active);
      await upload(owner, reviewed, adendaName, amendment);
      await confirm(owner, reviewed, "Registrar firma", "Confirmar firma", adendaName);
      await expect(reviewed.getByRole("status").filter({ hasText: /^Firmada$/ })).toBeVisible(active);
      await page.goto(orderPath);
      await expect(linked).toContainText("Firmada");
      await linkedAddendum.click();
      await expect(current).toContainText("12.009.350,41");
      await verifyOriginal(page, "Abrir PDF de la adenda", amendment);
      await originLink.click();
      const history = page.getByRole("region", { name: "Historial de la orden" });
      await expect(history.getByRole("listitem").filter({ hasText: "Orden de cambio enviada a aprobación" })).toContainText("Jefe de obra Demo");
      await expect(history.getByRole("listitem").filter({ hasText: "Orden de cambio aprobada" })).toContainText("Usuario Guía Demo");
      await expect(history.getByText("Cierre operativo de la orden registrado", { exact: true })).toBeVisible();
      for (const [width, height] of [[1440, 1000], [768, 1024], [430, 932], [390, 844]] as const) {
        await page.setViewportSize({ width, height });
        await capture(page, lines, info, "estimacion-" + width);
        await capture(page, linked, info, "adenda-vinculada-" + width);
      }
      const record = { rfiPath, orderPath, contractId, addendumId, orderStatus: "APPLIED", addendumStatus: "SIGNED",
        estimatedCostChange: "6750.10", contractualChange: "9350.41", contractualTotal: "12009350.41", currency: "ARS" };
      const path = info.outputPath("orden-adenda.json");
      await writeFile(path, JSON.stringify(record, null, 2), "utf8");
      await info.attach("Consulta, orden de cambio y adenda", { path, contentType: "application/json" });
    });
  } finally { await ownerContext.close(); }
});
