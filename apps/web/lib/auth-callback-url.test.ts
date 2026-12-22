import assert from "node:assert/strict";
import { test } from "node:test";
import { authErrorMessage, safeCallbackUrl } from "./auth-callback-url";

test("a Google profile mismatch points to account selection and support", () => {
  const message = authErrorMessage("GoogleAccountMismatch");
  assert.match(message ?? "", /Elegí otra cuenta/);
  assert.match(message ?? "", /soporte/);
});

test("callback locale normalization cannot turn an internal path into an external redirect", () => {
  assert.equal(safeCallbackUrl("/es//some-host.invalid//example.invalid/final"), "/dashboard");
  assert.equal(safeCallbackUrl("/es///example.invalid"), "/dashboard");
  assert.equal(
    safeCallbackUrl("/es/contabilidad/asientos?empresa=demo#detalle"),
    "/contabilidad/asientos?empresa=demo#detalle",
  );
});
