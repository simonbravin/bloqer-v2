import { randomUUID } from "node:crypto";
import type { Page, TestInfo } from "@playwright/test";
import { withIntakeOriginal } from "../fixtures/intake-original";
import { signInAs } from "../fixtures/jobsite-log-draft";
import { expect, test } from "./fixtures";

async function checkDetailLayout(page: Page) {
  const dimensions = await page.locator(".shell-page").last().evaluate(element => ({
    width: element.clientWidth, contentWidth: element.scrollWidth, viewport: window.innerWidth,
    right: element.getBoundingClientRect().right, left: element.getBoundingClientRect().left,
  }));
  expect(dimensions.contentWidth).toBeLessThanOrEqual(dimensions.width + 1);
  expect(dimensions.left).toBeGreaterThanOrEqual(-1);
  expect(dimensions.right).toBeLessThanOrEqual(dimensions.viewport + 1);
}

async function captureDetail(page: Page, info: TestInfo, name: string) {
  await checkDetailLayout(page);
  const path = info.outputPath(`${name}.png`);
  await page.locator(".shell-page").last().screenshot({ path, animations: "disabled" });
  await info.attach(name, { path, contentType: "image/png" });
}

test("el jefe revisa el original y cierra la observación que registró el capataz", async ({ page, context, browser, baseURL }, info) => {
  test.setTimeout(320_000);
  const observations = "/proyectos/a0000010-0000-4000-8000-000000000010/observaciones";
  const description = "Fijar la baranda del frente norte " + randomUUID().slice(0, 8);
  const photo = info.project.name === "phone";
  const filename = photo ? "Frente norte.png" : "Resolución frente norte.pdf";
  const mimeType = photo ? "image/png" : "application/pdf";
  await page.setContent('<figure style="width:280px;margin:0;padding:18px;font:16px sans-serif;background:#d1e6eb;color:#172732"><b>Frente norte</b><hr>Fijaciones colocadas y revisadas.</figure>');
  const original = photo ? await page.locator("figure").screenshot() : await page.pdf();
  const managerContext = await browser.newContext({
    baseURL, viewport: page.viewportSize(), isMobile: info.project.use.isMobile, hasTouch: info.project.use.hasTouch,
  });
  const manager = await managerContext.newPage();
  try {
    await withIntakeOriginal([context, managerContext], baseURL!, info.outputPath(filename), async () => {
      await Promise.all([signInAs(page, "foreman-ci@example.invalid"), signInAs(manager, "docs-pm@bloqer.demo")]);
      await page.goto(observations);
      await page.getByRole("link", { name: "Nueva observación", exact: true }).click();
      await page.getByLabel("Descripción", { exact: true }).fill(description);
      await page.getByLabel("Responsable", { exact: true }).selectOption({ label: "Capataz de prueba" });
      await page.getByRole("button", { name: "Registrar observación" }).click();
      await expect(page).toHaveURL(new RegExp(observations + "/[0-9a-f-]{36}$"), { timeout: 90_000 });
      const detail = page.url();
      await expect(page.getByRole("button", { name: "Cerrar observación" })).toHaveCount(0);
      await manager.goto(observations);
      await manager.getByRole("link", { name: description, exact: true }).click();
      await expect(manager).toHaveURL(detail, { timeout: 90_000 });
      const close = manager.getByRole("button", { name: "Cerrar observación", exact: true });
      await expect(close).toBeDisabled();
      await expect(manager.getByLabel("Foto o PDF de la resolución")).toHaveCount(0);
      await expect(manager.getByRole("group", { name: "Responsable" })).toContainText("Capataz de prueba");

      await page.getByLabel("Foto o PDF de la resolución").setInputFiles({ name: filename, mimeType, buffer: original });
      await page.getByRole("button", { name: "Adjuntar evidencia" }).click();
      await expect(page.getByRole("link", { name: filename })).toBeVisible({ timeout: 45_000 });
      await manager.reload();
      const file = manager.getByRole("link", { name: filename });
      const filePath = (await file.getAttribute("href"))!;
      const authorized = await manager.request.get(filePath, { maxRedirects: 0 });
      expect(authorized.status()).toBe(302);
      const bytes = await manager.evaluate(async url => {
        const response = await fetch(url);
        if (!response.ok) throw new Error("No se pudo abrir la evidencia");
        return Array.from(new Uint8Array(await response.arrayBuffer()));
      }, authorized.headers().location!);
      expect(Buffer.from(bytes)).toEqual(original);
      if (photo) {
        await expect.poll(() => manager.getByRole("img", { name: filename }).evaluate(image => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      }
      await expect(close).toBeEnabled();
      await captureDetail(manager, info, "evidencia-abierta");
      const originalSize = manager.viewportSize()!;
      const widths = photo ? [390, 430] : info.project.name === "desktop" ? [1440] : [];
      for (const width of widths) {
        await manager.setViewportSize({ width, height: width === 1440 ? 1000 : width === 390 ? 844 : 932 });
        await checkDetailLayout(manager);
      }
      if (widths.length) await manager.setViewportSize(originalSize);
      await close.click();
      if (info.project.name === "tablet") {
        await page.getByLabel("Nota de resolución (opcional)").fill("El responsable revisó también el anclaje.");
        await page.getByRole("button", { name: "Guardar nota" }).click();
        await expect(page.getByText("Nota guardada.", { exact: true })).toBeVisible();
        await manager.getByRole("button", { name: "Confirmar cierre" }).click();
        await expect(manager.getByText("Abierta", { exact: true })).toBeVisible();
        await expect(manager.getByRole("alert").filter({ hasText: "La evidencia cambió" })).toBeVisible();
        await expect(manager.getByText("El responsable revisó también el anclaje.", { exact: true })).toBeVisible();
        await close.click();
      }
      await manager.getByRole("button", { name: "Confirmar cierre" }).click();
      await expect(manager.getByText("Cerrada", { exact: true })).toBeVisible();
      await manager.reload();
      await expect(file).toHaveAttribute("href", filePath);
      await expect(close).toHaveCount(0);
      await expect(manager.getByRole("group", { name: "Cerrada por" })).toContainText("Jefe de obra Demo");
      await captureDetail(manager, info, "evidencia-cerrada");
    });
  } finally {
    await managerContext.close();
  }
});
