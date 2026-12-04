import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import type { BrowserContext, Route } from "@playwright/test";
import { apiKey, cdn } from "./intake-email.mjs";

const bucket = "isolated-browser-fixture.00000000000000000000000000000000.r2.cloudflarestorage.com";

/** Keep the actual uploaded bytes. The browser and the server SDK independently read the same object. */
type ProviderOriginal = { emailId: string; attachmentId: string; fileName: string; bytes: Buffer };

export async function withIntakeOriginal(context: BrowserContext | BrowserContext[], baseURL: string, file: string, run: () => Promise<void>, email?: ProviderOriginal) {
  const app = new URL(baseURL);
  if (app.hostname !== "127.0.0.1" || process.env.CI !== "true") throw new Error("Se requiere la demo local.");
  const port = Number(app.port) + 10000;
  const contexts = Array.isArray(context) ? context : [context];
  const objects = new Map<string, { file: string; mimeType: string; ready: Promise<void> }>();
  let sequence = 0;
  async function put(path: string, body: Buffer | null, mimeType: string | undefined, condition: string | undefined) {
    if (!body?.length || condition !== "*") return 400;
    if (objects.has(path)) return 412;
    const savedFile = ++sequence === 1 ? file : file + "." + sequence;
    const ready = writeFile(savedFile, body);
    objects.set(path, { file: savedFile, mimeType: mimeType ?? "application/octet-stream", ready });
    try { await ready; } catch (error) { objects.delete(path); throw error; }
    return 200;
  }
  const server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url!, app).pathname;
      if (email && req.method === "GET") {
        if (path === "/__resend/emails/receiving/" + email.emailId + "/attachments/" + email.attachmentId) {
          if (req.headers.authorization !== "Bearer " + apiKey) { res.writeHead(401).end(); return; }
          res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ object: "attachment", id: email.attachmentId,
            filename: email.fileName, content_type: "application/pdf", content_disposition: "attachment", content_id: null, size: email.bytes.length,
            download_url: "https://" + cdn + "/" + email.attachmentId })); return;
        }
        if (path === "/__resend-original/" + email.attachmentId) {
          if (req.headers.authorization) { res.writeHead(403).end(); return; }
          res.writeHead(200, { "Content-Type": "application/pdf", "Content-Length": email.bytes.length }).end(email.bytes); return;
        }
      }
      if (req.method === "PUT" && email && !path.startsWith("/__resend")) {
        const chunks: Buffer[] = [];
        for await (const chunk of req) chunks.push(chunk);
        const status = await put(path, Buffer.concat(chunks), req.headers["content-type"], req.headers["if-none-match"]);
        res.writeHead(status).end(); return;
      }
      const savedFile = objects.get(path);
      if (!savedFile || !["HEAD", "GET"].includes(req.method!)) {
        res.writeHead(404).end(); return;
      }
      await savedFile.ready;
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
      if (saved) {
        await saved.ready;
        return route.fulfill({ contentType: saved.mimeType, headers: { "Cache-Control": "no-store" }, body: await readFile(saved.file) });
      }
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
      const status = await put(path, request.postDataBuffer(), request.headers()["content-type"], request.headers()["if-none-match"]);
      return route.fulfill({ status, headers });
    }
    const savedFile = objects.get(path);
    if (request.method() !== "GET" || !savedFile) return route.fulfill({ status: 404, headers });
    await savedFile.ready;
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
