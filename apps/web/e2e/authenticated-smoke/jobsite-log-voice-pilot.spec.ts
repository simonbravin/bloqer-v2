import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { isPilotDatabase } from "@bloqer/database/multi-order-pilot-fixture";
import type { JobsiteLogProposal } from "@bloqer/ai";
import type { Page } from "@playwright/test";
import { logbook, saveAndVerifyJobsiteDraft, signInAs } from "../fixtures/jobsite-log-draft";
import { expect, test } from "./fixtures";

// Synthetic Spanish narration rendered with Windows speech synthesis. Chromium reads this file as its only microphone.
const sample = resolve(__dirname, "../fixtures/parte-diario-frente-norte.wav");
const original = "Parte de prueba. Dos de diciembre de dos mil veintiséis. Excavamos tres metros cúbicos en el sector norte. Colocamos dos metros cúbicos de hormigón en las bases.";
const reviewedNarrative = "El 2 de diciembre de 2026 excavamos 3 metros cúbicos en el sector norte y colocamos 2 metros cúbicos de hormigón en las bases.";
const tasks = [
  { wbs: "01.01 — Excavación y movimiento de suelos", description: "Excavación del sector norte", quantity: "3" },
  { wbs: "01.02 — Hormigón de fundación", description: "Hormigonado de bases", quantity: "2" },
];
const endpoint = "/api/ai/jobsite-log-preview";
const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

function expectBothTasks(text: string) {
  const words = normalize(text);
  expect(words, "Tiene que mencionar la excavación.").toMatch(/(?:excav|escav|cavamos|movimiento de (?:suelos|tierra))/);
  expect(words, "Tiene que mencionar el hormigonado.").toMatch(/(?:hormig|ormigon|concreto|colado de (?:las )?bases)/);
}

async function readProviderResponse(page: Page, button: string) {
  const [response] = await Promise.all([
    page.waitForResponse(result => result.request().method() === "POST" && new URL(result.url()).pathname === endpoint, { timeout: 80_000 }),
    page.getByRole("button", { name: button, exact: true }).click(),
  ]);
  const data = await response.json() as { transcript?: string; proposal?: JobsiteLogProposal; error?: string };
  // The application supplies user-facing errors. Keep HTTP headers and raw provider bodies out of the evidence.
  console.info(`${button}: HTTP ${response.status()}${data.error ? ` · ${data.error}` : ""}`);
  return { status: response.status(), data };
}

test.use({ permissions: ["microphone"], launchOptions: { args: [
  "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${sample}%noloop`,
] } });

test.describe("piloto local del parte con voz sintética y proveedor configurado", () => {
  test.skip(process.env.BLOQER_RUN_LIVE_JOBSITE_PILOT !== "1", "Se ejecuta expresamente con proveedor real en la demo local.");

  test("el capataz graba, revisa y guarda el parte que el jefe comprueba", async ({ page, browser, baseURL }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "Un solo parte por ejecución del piloto.");
    test.setTimeout(300_000);
    if (process.env.CI !== "true" || !baseURL || new URL(baseURL).hostname !== "127.0.0.1" || !isPilotDatabase(process.env)) {
      throw new Error("El piloto requiere la base y la aplicación de la demo local.");
    }
    const bytes = readFileSync(sample);
    const data = bytes.indexOf("data", 36);
    expect(bytes.toString("ascii", 8, 12)).toBe("WAVE");
    expect(data).toBeGreaterThan(35);
    const durationMs = Math.ceil(1000 * bytes.readUInt32LE(data + 4) / bytes.readUInt32LE(28));
    expect(durationMs).toBeLessThan(55_000);
    await signInAs(page, "foreman-ci@example.invalid");
    await page.goto(`${logbook}/nuevo`);
    const preparation = page.getByRole("region", { name: "Preparar parte", exact: true });
    await preparation.getByRole("button", { name: "Grabar relato", exact: true }).click();
    const stop = preparation.getByRole("button", { name: "Detener grabación", exact: true });
    await expect(stop).toBeVisible();
    // MediaRecorder consumes the real-time test device. Waiting for the spoken sentence is part of the assertion.
    await new Promise<void>(done => setTimeout(done, durationMs + 600));
    await stop.click();
    const audio = preparation.getByLabel("Escuchar relato", { exact: true });
    await expect(audio).toHaveAttribute("src", /^blob:/);
    const capture = await audio.evaluate(async element => {
      const content = await (await fetch((element as HTMLAudioElement).src)).arrayBuffer();
      const byteLength = content.byteLength;
      const digest = await crypto.subtle.digest("SHA-256", content);
      const value = await new OfflineAudioContext(1, 1, 16000).decodeAudioData(content);
      const channel = value.getChannelData(0);
      const energy = channel.reduce((sum, amplitude) => sum + amplitude * amplitude, 0) / channel.length;
      return { bytes: byteLength, duration: value.duration, rms: Math.sqrt(energy),
        sha256: Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("") };
    });
    expect(capture.duration).toBeGreaterThan(durationMs / 1000 - 1);
    expect(capture.bytes).toBeGreaterThan(0);
    expect(capture.bytes).toBeLessThanOrEqual(3 * 1024 * 1024);
    expect(capture.rms).toBeGreaterThan(0.001);

    const narrative = preparation.getByRole("textbox", { name: /^Relato del día/ });
    const transcription = await readProviderResponse(page, "Transcribir audio");
    if (transcription.data.transcript) await expect(narrative).toHaveValue(transcription.data.transcript);
    await narrative.fill(reviewedNarrative);
    const proposal: Awaited<ReturnType<typeof readProviderResponse>> = transcription.status === 429 && await preparation.getByRole("button", { name: "Preparar propuesta", exact: true }).isDisabled()
      ? { status: 429, data: { error: "Esperá a que se renueve el cupo de lectura." } }
      : await readProviderResponse(page, "Preparar propuesta");
    const readings = { original, capture, transcription, reviewedNarrative, proposal };
    await writeFile(testInfo.outputPath("lectura-del-relato.json"), JSON.stringify(readings, null, 2));
    if (proposal.data.proposal) {
      const apply = preparation.getByRole("button", { name: "Usar propuesta", exact: true });
      await expect(apply).toBeDisabled();
      await preparation.getByRole("checkbox", { name: /Revisé la propuesta/ }).check();
      await apply.click();
    } else {
      await preparation.getByRole("button", { name: "Continuar manualmente", exact: true }).click();
    }
    const date = "2026-12-02";
    const title = `Parte de voz del frente norte · ${randomUUID().slice(0, 8)}`;
    const dateInput = page.getByLabel("Fecha *", { exact: true }).and(page.locator(":visible"));
    const proposedDateInForm = await dateInput.inputValue();
    const notes = page.getByRole("textbox", { name: "Notas generales" });
    const proposedNotesInForm = await notes.innerText();
    await dateInput.fill(date);
    await page.getByLabel("Título", { exact: true }).and(page.locator(":visible")).fill(title);
    await notes.fill(reviewedNarrative);
    const id = await saveAndVerifyJobsiteDraft({ page, browser, baseURL, testInfo, title, date, dateHeading: "miércoles, 2 de diciembre de 2026", reviewedNarrative, tasks });
    const evidence = { id, status: "DRAFT", title, date, tasks, source: "Micrófono de prueba Chromium, voz sintética", original,
      originalSha256: createHash("sha256").update(bytes).digest("hex"), capture, transcription, reviewedNarrative, proposal, proposedDateInForm, proposedNotesInForm };
    const path = testInfo.outputPath("parte-diario-voz.json");
    await writeFile(path, JSON.stringify(evidence, null, 2));
    await testInfo.attach("parte-diario-voz", { path, contentType: "application/json" });
    // Complete the independent two-role verification before reporting a provider outage.
    expect(transcription.status, transcription.data.error).toBe(200);
    expectBothTasks(transcription.data.transcript ?? "");
    expect(proposal.status, proposal.data.error).toBe(200);
    expect(proposal.data.proposal?.logDate).toBe(date);
    expectBothTasks(proposal.data.proposal?.generalNotes ?? "");
    expect(normalize(proposedNotesInForm)).toBe(normalize(proposal.data.proposal?.generalNotes ?? ""));
    expect(proposedDateInForm).toBe(date);
  });
});
