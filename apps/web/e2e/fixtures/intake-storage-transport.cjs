// The browser test owns the synthetic bucket and the simulated receiving provider on loopback.
/* eslint-disable @typescript-eslint/no-require-imports -- Node loads this synchronous CommonJS preload before the SDK. */
const https = require("node:https");
const http = require("node:http");
const { syncBuiltinESMExports } = require("node:module");
/* eslint-enable @typescript-eslint/no-require-imports */

const bucket = "isolated-browser-fixture.00000000000000000000000000000000.r2.cloudflarestorage.com";
const app = new URL(process.env.AUTH_URL);
const database = new URL(process.env.DATABASE_URL);
if (process.env.CI !== "true" || app.hostname !== "127.0.0.1" ||
    database.hostname !== "127.0.0.1" || database.pathname !== "/bloqer_ci_pilot") {
  throw new Error("El transporte del piloto requiere la demo local de CI.");
}
const request = https.request;
https.request = function (options, ...args) {
  const host = options?.hostname ?? options?.host;
  if (host !== bucket) {
    if (host?.endsWith(".r2.cloudflarestorage.com")) throw new Error("Bucket ajeno a la prueba.");
    return request.call(this, options, ...args);
  }
  const range = options.headers.range ?? options.headers.Range;
  return http.request({ method: options.method, path: options.path, headers: {
    ...(range ? { range } : {}),
  }, hostname: "127.0.0.1", port: Number(app.port) + 10000 }, ...args);
};
syncBuiltinESMExports();

const fetch = globalThis.fetch;
globalThis.fetch = function fixtureFetch(input, init) {
  const source = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  let path;
  if (source.hostname === bucket) path = source.pathname;
  else if (source.hostname === "api.resend.com" && /^\/emails\/receiving\/[a-f0-9-]+\/attachments\/[a-f0-9-]+$/.test(source.pathname)) {
    path = "/__resend" + source.pathname;
  } else if (source.hostname === "originales.correo-demo.example.invalid") {
    path = "/__resend-original" + source.pathname;
  } else {
    if (source.hostname === "api.resend.com" || source.hostname.endsWith(".r2.cloudflarestorage.com")) {
      throw new Error("Sólo se admite el proveedor sintético del recorrido.");
    }
    return fetch.call(this, input, init);
  }
  const request = new Request(input, init);
  const target = new URL(app);
  target.port = String(Number(app.port) + 10000);
  target.pathname = path;
  target.search = "";
  return fetch(target, { method: request.method, headers: request.headers, signal: request.signal, redirect: "error",
    ...(request.body ? { body: request.body, duplex: "half" } : {}) });
};
