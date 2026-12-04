// The authenticated smoke server signs URLs for this synthetic bucket. Route
// only its SDK reads to the object store owned by the running browser test.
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
