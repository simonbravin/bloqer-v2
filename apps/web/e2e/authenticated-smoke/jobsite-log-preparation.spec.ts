import { randomUUID } from "node:crypto";
import type { JobsiteLogProposal } from "@bloqer/ai";
import { logbook, saveAndVerifyJobsiteDraft, signInAs } from "../fixtures/jobsite-log-draft";
import { expect, test } from "./fixtures";

const projectId = "a0000010-0000-4000-8000-000000000010";

test("jobsite proposal preserves manual edits, missing date and original photo through attachment retry", async ({ page }, testInfo) => {
  const newPath = `${logbook}/nuevo`;
  const documentId = "a0000d20-0000-4000-8000-000000000901";
  const original = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64");
  const fileName = `anotaciones-${testInfo.project.name}.png`;
  const title = `Parte asistido ${testInfo.project.name}`;
  const proposal: JobsiteLogProposal = { logDate: null, title: "Propuesta sintética", workFront: "Norte", shift: null, weather: null, generalNotes: "Se revisó el frente norte. Completar fecha." };
  let releaseLate: (() => void) | undefined;
  let delayFirst = true, creates = 0, puts = 0, confirms = 0, audioReads = 0, photoReads = 0;
  const uploads: Array<{ linkedEntityId: string; idempotencyKey: string; originalFileName: string }> = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === newPath) creates++;
  });
  await page.route("**/api/ai/jobsite-log-preview", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { enabled: true } });
    const body = route.request().postData() ?? "";
    if (route.request().headers()["content-type"]?.includes("application/json")) {
      if (delayFirst) {
        delayFirst = false;
        await new Promise<void>((resolve) => { releaseLate = resolve; });
        await route.fulfill({ json: { proposal } }).catch(() => undefined);
        return;
      }
      expect(route.request().postDataJSON().text).toBe("Relato corregido antes de preparar.");
      return route.fulfill({ json: { proposal } });
    }
    expect(body).toContain(projectId);
    if (body.includes('\r\n\r\naudio\r\n')) { audioReads++; return route.fulfill({ json: { transcript: "Relato transcrito." } }); }
    photoReads++; return route.fulfill({ json: { proposal } });
  });
  await page.route("**/api/documents/initiate-upload", async (route) => {
    const payload = route.request().postDataJSON(); uploads.push(payload);
    expect(payload.projectId).toBe(projectId); expect(payload.linkedEntityType).toBe("JOBSITE_LOG");
    expect(payload.category).toBe("JOBSITE_EVIDENCE"); expect(payload.originalFileName).toBe(fileName);
    return route.fulfill({ json: { documentId, uploadUrl: "https://storage.example.test/jobsite-original", storageConfigured: true, status: "UPLOADING" } });
  });
  await page.route("https://storage.example.test/jobsite-original", async (route) => {
    puts++; expect(route.request().postDataBuffer()).toEqual(original);
    if (puts === 1) return route.abort("failed");
    return route.fulfill({ status: 201 });
  });
  await page.route(`**/api/documents/${documentId}/confirm`, async (route) => { confirms++; return route.fulfill({ json: { ok: true } }); });
  await signInAs(page, process.env.E2E_USER_EMAIL!);
  await page.goto(newPath);
  const narrative = page.getByLabel("Relato del día (revisá la transcripción si usaste audio)", { exact: true });
  await narrative.fill("Primera propuesta que será descartada.");
  await page.getByRole("button", { name: "Preparar propuesta", exact: true }).click();
  await expect.poll(() => Boolean(releaseLate)).toBe(true);
  await page.getByRole("button", { name: "Cancelar preparación", exact: true }).click();
  await page.getByRole("button", { name: "Continuar manualmente", exact: true }).click();
  await page.getByLabel("Título", { exact: true }).fill("Edición manual conservada");
  releaseLate!();
  await expect(page.getByLabel("Título", { exact: true })).toHaveValue("Edición manual conservada");
  await expect(page.getByRole("heading", { name: "Propuesta para revisar", exact: true })).toHaveCount(0);

  await page.goto(newPath);
  await page.getByRole("button", { name: "Descartar copia", exact: true }).click();
  const input = page.getByLabel("Audio o foto de anotaciones (hasta 3 MiB)", { exact: true });
  await input.setInputFiles({ name: "relato.wav", mimeType: "audio/wav", buffer: Buffer.from("RIFF0000WAVEsynthetic") });
  await page.getByRole("button", { name: "Transcribir audio", exact: true }).click();
  await expect(narrative).toHaveValue("Relato transcrito.");
  await narrative.fill("Relato corregido antes de preparar.");
  await page.getByRole("button", { name: "Preparar propuesta", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Propuesta para revisar", exact: true })).toBeVisible();
  await input.setInputFiles({ name: fileName, mimeType: "image/png", buffer: original });
  await page.getByRole("button", { name: "Leer foto", exact: true }).click();
  const apply = page.getByRole("button", { name: "Usar propuesta", exact: true });
  await expect(apply).toBeDisabled();
  await page.getByRole("checkbox", { name: "Revisé la propuesta con el relato o la foto original.", exact: true }).check();
  await apply.click();
  await expect(page.getByLabel("Fecha *", { exact: true })).toHaveValue("");
  await page.getByLabel("Fecha *", { exact: true }).fill("2026-11-29");
  await page.getByLabel("Título", { exact: true }).fill(title);
  await expect(page.getByRole("button", { name: "Agregar foto original a los adjuntos", exact: true })).toBeVisible();
  expect(uploads).toHaveLength(0); expect(creates).toBe(0);
  await page.getByRole("button", { name: "Agregar foto original a los adjuntos", exact: true }).click();
  await expect(page.getByRole("button", { name: "Agregar foto original a los adjuntos", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Crear parte", exact: true }).click();
  await expect(page.getByText("1 foto no pudo subirse. El parte quedó guardado. Podés reintentar las fotos o abrir el parte.", { exact: true })).toBeVisible({ timeout: 30_000 });
  const detailHref = await page.getByRole("link", { name: "Ver parte", exact: true }).getAttribute("href");
  expect(detailHref).toBe(`/proyectos/${projectId}/libro-obra/${uploads[0]!.linkedEntityId}`);
  expect(creates).toBe(1);
  await page.getByRole("button", { name: "Reintentar pendientes", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`${detailHref}$`), { timeout: 30_000 });
  expect(creates).toBe(1); expect(puts).toBe(2); expect(confirms).toBe(1);
  expect(audioReads).toBe(1); expect(photoReads).toBe(1);
  expect(uploads).toHaveLength(2); expect(uploads[1]).toEqual(uploads[0]);
  await expect(page.getByRole("button", { name: "Enviar a revisión", exact: true })).toBeVisible();
  await expect(page.getByText(title, { exact: true }).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("foreman reviews the narrative and the project manager verifies the date and tasks of the same draft", async ({ page, browser, baseURL }, testInfo) => {
  const title = `Parte del frente norte · ${testInfo.project.name} · ${randomUUID().slice(0, 8)}`;
  const initialNarrative = "Se trabajó en el sector sur.";
  const reviewedNarrative = "El 27 de noviembre se excavó el sector norte y se hormigonaron las bases.";
  const date = "2026-11-27";
  const dateHeading = "viernes, 27 de noviembre de 2026";
  const tasks = [
    { wbs: "01.01 — Excavación y movimiento de suelos", description: "Excavación del sector norte", quantity: "3" },
    { wbs: "01.02 — Hormigón de fundación", description: "Hormigonado de bases", quantity: "2" },
  ];
  const prepared: string[] = [];
  await signInAs(page, "foreman-ci@example.invalid");
  await page.route("**/api/ai/jobsite-log-preview", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { enabled: true } });
    const input = route.request().postDataJSON();
    expect(input.projectId).toBe(projectId);
    prepared.push(input.text);
    const proposal: JobsiteLogProposal = {
      logDate: "2026-11-26", title, workFront: "Norte", shift: null, weather: null, generalNotes: input.text,
    };
    return route.fulfill({ json: { proposal } });
  });
  await page.goto(`${logbook}/nuevo`);
  const narrative = page.getByRole("textbox", { name: /^Relato del día/ });
  const prepare = page.getByRole("button", { name: "Preparar propuesta", exact: true });
  const apply = page.getByRole("button", { name: "Usar propuesta", exact: true });
  const reviewed = page.getByRole("checkbox", { name: /Revisé la propuesta con el relato/ });
  await narrative.fill(initialNarrative);
  await prepare.click();
  await reviewed.check();
  await narrative.fill(reviewedNarrative);
  await expect(apply).toHaveCount(0);
  await prepare.click();
  await expect(apply).toBeDisabled();
  await reviewed.check();
  await apply.click();
  expect(prepared).toEqual([initialNarrative, reviewedNarrative]);

  const dateInput = page.getByLabel("Fecha *", { exact: true }).and(page.locator(":visible"));
  await expect(dateInput).toHaveValue("2026-11-26");
  await dateInput.fill(date);
  await expect(page.getByRole("textbox", { name: "Notas generales" })).toHaveText(reviewedNarrative);
  await saveAndVerifyJobsiteDraft({ page, browser, baseURL, testInfo, title, date, dateHeading, reviewedNarrative, tasks });
});
