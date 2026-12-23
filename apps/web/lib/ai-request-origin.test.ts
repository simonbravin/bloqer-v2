import assert from "node:assert/strict";
import { test } from "node:test";
import { isSameOriginAiRequest } from "./ai-request-origin";

test("AI reads allow only the exact configured app behind an internal URL with same-origin browser evidence", () => {
  const previous = process.env.AUTH_URL;
  process.env.AUTH_URL = "http://127.0.0.1:3178";
  const check = (origin: string, site?: string) => isSameOriginAiRequest(new Request("http://localhost:3178/api/ai/chat", {
    method: "POST", headers: { origin, ...(site ? { "sec-fetch-site": site } : {}) },
  }));
  try {
    assert.ok(check("http://localhost:3178"));
    assert.ok(check(process.env.AUTH_URL, "same-origin"));
    assert.ok(!check(process.env.AUTH_URL));
    assert.ok(!check(process.env.AUTH_URL, "same-site"));
    assert.ok(!check(process.env.AUTH_URL, "cross-site"));
    assert.ok(!check("http://127.0.0.1:3179", "same-origin"));
    assert.ok(!check("https://example.invalid", "same-origin"));
  } finally {
    if (previous === undefined) delete process.env.AUTH_URL;
    else process.env.AUTH_URL = previous;
  }
});
