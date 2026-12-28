import assert from "node:assert/strict";
import { test } from "node:test";
import { checkCertificateModel } from "./contract-certificate-deployment";

const production = {
  VERCEL: "1",
  VERCEL_ENV: "production",
  BLOQER_AI_ENABLED: "true",
  BLOQER_AI_ALLOW_PRODUCTION: "true",
  BLOQER_AI_CERTIFICATION_PREVIEW_ENABLED: "true",
  BLOQER_AI_CERTIFICATION_MODEL: "pdf-model",
  BLOQER_AI_MODEL: "chat-model",
  OPENAI_API_KEY: "test-only",
};

test("certificate deployment check never contacts nonstandard endpoints or runs outside enabled production", async () => {
  let calls = 0;
  for (const override of [
    { VERCEL_ENV: "preview" },
    { VERCEL: "0" },
    { BLOQER_AI_ALLOW_PRODUCTION: "false" },
    { BLOQER_AI_ENABLED: "0" },
    { BLOQER_AI_CERTIFICATION_PREVIEW_ENABLED: "" },
    { OPENAI_API_KEY: "" },
    { BLOQER_AI_BASE_URL: "not-a-url" },
    { BLOQER_AI_MODEL: "../chat" },
    { BLOQER_AI_BASE_URL: "https://example.invalid/v1" },
    { BLOQER_AI_PROVIDER: "fake" },
    { BLOQER_AI_CERTIFICATION_MODEL: "../models" },
  ]) {
    const result = await checkCertificateModel({ ...production, ...override }, async () => {
      calls++;
      return Response.json({});
    });
    assert.doesNotMatch(result, /verified/);
  }
  assert.equal(calls, 0);
});

test("normal builds do not require catalog access and never claim inference was verified", async (t) => {
  const network = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 403 }));
  assert.equal(await checkCertificateModel(production), "configured (offline check)");
  const common = { ...production, BLOQER_AI_MODEL: "gpt-6.1-terra" };
  assert.equal(await checkCertificateModel(common), "configured (offline check)");
  for (const override of ["", "gpt-6.1-terra"]) {
    assert.equal(
      await checkCertificateModel({ ...common, BLOQER_AI_CERTIFICATION_MODEL: override }),
      "configured, base and certificates use gpt-6.1-terra (offline check)",
    );
  }
  assert.equal(await checkCertificateModel({ ...common, OPENAI_API_KEY: "" }), "missing configuration");
  assert.equal(network.mock.callCount(), 0);
});

test("certificate deployment check requests metadata only and suppresses vendor error details", async () => {
  const seen: Request[] = [];
  const result = await checkCertificateModel(production, async (url, init) => {
    seen.push(new Request(url, init));
    return Response.json({ id: "pdf-model" });
  });
  assert.equal(result, "enabled, model verified");
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.url, "https://api.openai.com/v1/models/pdf-model");
  assert.equal(seen[0]!.redirect, "error");
  assert.equal(seen[0]!.method, "GET");
  assert.equal(seen[0]!.body, null);
  assert.equal(
    await checkCertificateModel(production, async () => new Response("secret", { status: 403 })),
    "model lookup HTTP 403",
  );
  assert.equal(
    await checkCertificateModel(production, async () => {
      throw new Error("secret");
    }),
    "model lookup unavailable",
  );
  assert.equal(
    await checkCertificateModel(production, async () => Response.json({ id: "chat-model" })),
    "unexpected model metadata",
  );
});
