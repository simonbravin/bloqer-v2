import assert from "node:assert/strict";
import { test } from "node:test";

import { canMutateDocumentByLink, canViewDocumentByLink } from "./document-link-scope";

test("T01 request evidence and commercial offer attachments have distinct permissions", () => {
  assert.equal(canViewDocumentByLink("PURCHASE_REQUEST", ["SITE_FOREMAN"], "project"), true);
  assert.equal(canMutateDocumentByLink("PURCHASE_REQUEST", ["SITE_FOREMAN"], "project"), true);
  assert.equal(canViewDocumentByLink("PROCUREMENT_QUOTE", ["SITE_FOREMAN"], "project"), false);
  assert.equal(canMutateDocumentByLink("PROCUREMENT_QUOTE", ["SITE_FOREMAN"], "project"), false);
  assert.equal(canViewDocumentByLink("PROCUREMENT_QUOTE", ["PROCUREMENT"], "project"), true);
  assert.equal(canMutateDocumentByLink("PROCUREMENT_QUOTE", ["PROCUREMENT"], "project"), true);
  assert.equal(canViewDocumentByLink("PROCUREMENT_QUOTE", ["SITE_FOREMAN", "PROCUREMENT"], "project"), true);
  assert.equal(canViewDocumentByLink("PROCUREMENT_QUOTE", ["VIEWER"], "project"), true);
  assert.equal(canMutateDocumentByLink("PROCUREMENT_QUOTE", ["VIEWER"], "project"), false);
});
