import { expect, test } from "./fixtures";

const projectId = "a0000010-0000-4000-8000-000000000010";

test("jobsite microphone stays local, releases on cancellation and transcribes only on request", async ({ page }) => {
  const newPath = `/proyectos/${projectId}/libro-obra/nuevo`;
  let transcriptions = 0, creates = 0, uploads = 0;
  // Browser UI + real capture hook; no real microphone, provider or media storage.
  await page.addInitScript(() => {
    const state = { active: 0, deniedNext: true };
    Object.defineProperty(window, "__jobsiteRecorder", { value: state });
    Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => {
      if (state.deniedNext) { state.deniedNext = false; throw new DOMException("Synthetic denial", "NotAllowedError"); }
      state.active++;
      let stopped = false;
      return { getTracks: () => [{ stop: () => { if (!stopped) { stopped = true; state.active--; } } }] };
    } } });
    class Recorder {
      state = "inactive";
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      static isTypeSupported(mime: string) { return mime.startsWith("audio/webm"); }
      start() { this.state = "recording"; }
      stop() {
        if (this.state !== "recording") return;
        this.state = "inactive";
        queueMicrotask(() => {
          this.ondataavailable?.({ data: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 1])], { type: "audio/webm" }) });
          this.onstop?.();
        });
      }
    }
    Object.defineProperty(window, "MediaRecorder", { configurable: true, value: Recorder });
  });
  page.on("request", request => {
    if (request.method() !== "POST") return;
    const path = new URL(request.url()).pathname;
    if (path === newPath) creates++;
    if (path === "/api/documents/initiate-upload") uploads++;
  });
  await page.route("**/api/ai/jobsite-log-preview", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { enabled: true } });
    transcriptions++;
    const body = route.request().postData() ?? "";
    expect(body).toContain('filename="relato.webm"');
    expect(body).toContain("audio/webm"); expect(body).toContain(projectId);
    expect(body).toContain('\r\n\r\naudio\r\n');
    return route.fulfill({ json: { transcript: "Relato transcrito para revisar." } });
  });
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(process.env.E2E_USER_EMAIL!);
  await page.getByLabel("Contraseña", { exact: true }).fill(process.env.E2E_USER_PASSWORD!);
  await page.getByRole("button", { name: "Iniciar sesión", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 30_000 });
  await page.goto(newPath);
  const main = page.getByRole("main");
  const preparation = main.getByRole("region", { name: "Preparar parte", exact: true });
  const activeTracks = () => page.evaluate(() => (window as unknown as { __jobsiteRecorder: { active: number } }).__jobsiteRecorder.active);
  const record = preparation.getByRole("button", { name: "Grabar relato", exact: true });
  const narrative = preparation.getByLabel("Relato del día (revisá la transcripción si usaste audio)", { exact: true });
  await narrative.fill("Relato manual previo.");
  await record.click();
  await expect(preparation.getByRole("alert")).toContainText("No se pudo acceder al micrófono");
  await expect(narrative).toHaveValue("Relato manual previo.");
  await expect.poll(activeTracks).toBe(0);

  await record.click();
  await expect(preparation.getByRole("button", { name: "Detener grabación", exact: true })).toBeVisible();
  await expect.poll(activeTracks).toBe(1);
  await preparation.getByRole("button", { name: "Cancelar preparación", exact: true }).click();
  await expect.poll(activeTracks).toBe(0);
  await expect(preparation.getByLabel("Escuchar relato", { exact: true })).toHaveCount(0);
  expect(transcriptions).toBe(0);

  await record.click();
  await preparation.getByRole("button", { name: "Detener grabación", exact: true }).click();
  await expect.poll(activeTracks).toBe(0);
  await expect(preparation.getByLabel("Escuchar relato", { exact: true })).toHaveAttribute("src", /^blob:/);
  expect(transcriptions).toBe(0); expect(uploads).toBe(0); expect(creates).toBe(0);
  await preparation.getByRole("button", { name: "Transcribir audio", exact: true }).click();
  await expect(narrative).toHaveValue("Relato manual previo.");
  await preparation.getByRole("button", { name: "Conservar mi relato", exact: true }).click();
  await expect(narrative).toHaveValue("Relato manual previo.");
  await preparation.getByRole("button", { name: "Transcribir audio", exact: true }).click();
  await preparation.getByRole("button", { name: "Reemplazar mi relato", exact: true }).click();
  await expect(narrative).toHaveValue("Relato transcrito para revisar.");
  await narrative.fill("Relato corregido desde la grabación.");
  await preparation.getByRole("button", { name: "Continuar manualmente", exact: true }).click();
  await expect(main.getByRole("button", { name: "Crear parte", exact: true })).toBeVisible();
  await expect(main.getByText("Relato corregido desde la grabación.", { exact: true })).toBeVisible();
  expect(transcriptions).toBe(2); expect(creates).toBe(0); expect(uploads).toBe(0);
  expect(await activeTracks()).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
