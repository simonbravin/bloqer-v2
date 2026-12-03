import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import type { BrowserContext, Route } from "@playwright/test";

const bucket = "isolated-browser-fixture.00000000000000000000000000000000.r2.cloudflarestorage.com";

/** Keep the actual uploaded bytes. The browser and the server SDK independently read the same object. */
export async function withIntakeOriginal(context: BrowserContext | BrowserContext[], baseURL: string, file: string, run: () => Promise<void>) {
  const app = new URL(baseURL);
  if (app.hostname !== "127.0.0.1" || process.env.CI !== "true") throw new Error("Se requiere la demo local.");
  const port = Number(app.port) + 10000;
  const contexts = Array.isArray(context) ? context : [context];
  const objects = new Map<string, { file: string; mimeType: string }>();
  const server = createServer(async (req, res) => {
    try {
      const savedFile = objects.get(new URL(req.url!, app).pathname);
      if (!savedFile || !["HEAD", "GET"].includes(req.method!)) {
        res.writeHead(404).end(); return;
      }
      const body = await readFile(savedFile.file);
      const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? "");
      const start = range ? Number(range[1]) : 0;
      const end = range ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
      const headers = { "Content-Type": savedFile.mimeType, "Content-Length": end - start + 1,
        ...(range ? { "Content-Range": `bytes ${start}-${end}/${body.length}` } : {}) };
      res.writeHead(range ? 206 : 200, headers).end(req.method === "HEAD" ? undefined : body.subarray(start, end + 1));
    } catch { res.writeHead(500).end(); }
  });
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(port, "127.0.0.1", resolve));
  const pattern = `https://${bucket}/**`;
  const inlineDownload = (url: URL) => url.origin === app.origin &&
    /^\/api\/documents\/[0-9a-f-]{36}\/download$/.test(url.pathname) && url.searchParams.get("disposition") === "inline";
  // Playwright routes only the initial request in a redirect chain. Authorize the
  // image with the real portal before serving the exact object from the fake bucket.
  const serveAuthorizedImage = async (route: Route) => {
    if (route.request().resourceType() !== "image") return route.continue();
    const response = await route.fetch({ maxRedirects: 0 });
    const location = response.headers().location;
    if (response.status() === 302 && location) {
      const target = new URL(location, app);
      const saved = target.origin === `https://${bucket}` ? objects.get(target.pathname) : undefined;
      if (saved) return route.fulfill({
        contentType: saved.mimeType, headers: { "Cache-Control": "no-store" }, body: await readFile(saved.file),
      });
    }
    return route.fulfill({ response });
  };
  const serveObject = async (route: Route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const headers = { "Access-Control-Allow-Origin": app.origin, "Access-Control-Allow-Methods": "PUT,GET,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type,If-None-Match" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (request.method() === "PUT") {
      if (objects.has(path)) return route.fulfill({ status: 412, headers });
      const body = request.postDataBuffer();
      if (!body || request.headers()["if-none-match"] !== "*") return route.fulfill({ status: 400, headers });
      const savedFile = objects.size ? `${file}.${objects.size + 1}` : file;
      await writeFile(savedFile, body);
      objects.set(path, { file: savedFile, mimeType: request.headers()["content-type"] ?? "application/octet-stream" });
      return route.fulfill({ status: 200, headers });
    }
    const savedFile = objects.get(path);
    if (request.method() !== "GET" || !savedFile) return route.fulfill({ status: 404, headers });
    return route.fulfill({ contentType: savedFile.mimeType, headers, body: await readFile(savedFile.file) });
  };
  try {
    await Promise.all(contexts.map(ctx => ctx.route(pattern, serveObject)));
    await Promise.all(contexts.map(ctx => ctx.route(inlineDownload, serveAuthorizedImage)));
    await run();
  } finally {
    await Promise.all(contexts.map(ctx => ctx.unroute(pattern, serveObject)));
    await Promise.all(contexts.map(ctx => ctx.unroute(inlineDownload, serveAuthorizedImage)));
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}
