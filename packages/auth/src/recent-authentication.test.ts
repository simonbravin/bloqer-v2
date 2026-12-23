import assert from "node:assert/strict";
import { test } from "node:test";
import { recentAuthentication } from "./recent-authentication";

test("new password sign-in and a recent Google authentication are eligible", () => {
  const now = 1_810_000_000_000;
  assert.equal(recentAuthentication("credentials", null, now), now);
  assert.equal(recentAuthentication("google", now / 1000 - 20, now), now - 20_000);
});

test("a silent OAuth refresh, stale, untrusted or future timestamp never supplies fresh identity", () => {
  const now = 1_810_000_000_000;
  for (const time of [undefined, "1810000000", NaN, now / 1000 - 305, now / 1000 + 10]) {
    assert.equal(recentAuthentication("google", time, now), undefined);
  }
  assert.equal(recentAuthentication(undefined, now / 1000, now), undefined);
});
