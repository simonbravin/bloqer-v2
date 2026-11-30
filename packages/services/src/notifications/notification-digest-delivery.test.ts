import assert from "node:assert/strict";
import { it } from "node:test";
import type { EmailSendResult } from "@bloqer/email";
import { sendDigestEmailAndRecordAcceptance } from "./notification-digest-delivery";

const accepted: EmailSendResult = { ok: true, provider: "resend", messageId: "synthetic-provider-id" };

it("records a known acceptance even when its initial checkpoint write fails, without another POST", async () => {
  let posts = 0, writes = 0;
  const result = await sendDigestEmailAndRecordAcceptance({
    send: async () => { posts++; return accepted; },
    rememberAcceptance: async id => { assert.equal(id, accepted.messageId); throw new Error("checkpoint unavailable"); },
    markSent: async id => { writes++; assert.equal(id, accepted.messageId); },
  });
  assert.deepEqual(result, accepted);
  assert.equal(posts, 1); assert.equal(writes, 1);
});

it("retries the final local write with the same provider ID after both earlier writes fail", async () => {
  let posts = 0, writes = 0;
  let savedId: string | undefined;
  await sendDigestEmailAndRecordAcceptance({
    send: async () => { posts++; return accepted; },
    rememberAcceptance: async () => { throw new Error("checkpoint unavailable"); },
    markSent: async id => {
      writes++;
      if (writes === 1) throw new Error("first final write unavailable");
      savedId = id;
    },
  });
  assert.equal(savedId, accepted.messageId);
  assert.equal(posts, 1); assert.equal(writes, 2);
});

it("preserves the recovery checkpoint and repeats only an idempotent final write after a lost DB response", async () => {
  let posts = 0, writes = 0;
  const stored: { id: string | undefined; status: "PENDING" | "SENT" } = { id: undefined, status: "PENDING" };
  await sendDigestEmailAndRecordAcceptance({
    send: async () => { posts++; return accepted; },
    rememberAcceptance: async id => { stored.id = id; },
    markSent: async id => {
      writes++;
      assert.equal(stored.id, id);
      stored.status = "SENT";
      if (writes === 1) throw new Error("response lost after commit");
    },
  });
  assert.equal(stored.status, "SENT");
  assert.equal(posts, 1); assert.equal(writes, 2);
});

it("surfaces exhausted persistence failure without sending again or claiming local success", async () => {
  let posts = 0, writes = 0;
  await assert.rejects(() => sendDigestEmailAndRecordAcceptance({
    send: async () => { posts++; return accepted; },
    rememberAcceptance: async () => { throw new Error("checkpoint unavailable"); },
    markSent: async () => { writes++; throw new Error("final write unavailable"); },
  }), /final write unavailable/);
  assert.equal(posts, 1); assert.equal(writes, 2);
});

it("leaves rejected, unconfirmed and disabled outcomes to the existing digest policy", async () => {
  for (const outcome of [
    { ok: false, provider: "resend", failureKind: "rejected", error: "validation_error" },
    { ok: false, provider: "resend", failureKind: "unconfirmed", error: "timeout" },
    { ok: true, provider: "disabled" },
  ] satisfies EmailSendResult[]) {
    let posts = 0;
    const result = await sendDigestEmailAndRecordAcceptance({
      send: async () => { posts++; return outcome; },
      rememberAcceptance: async () => { assert.fail("No accepted message to record"); },
      markSent: async () => { assert.fail("No accepted message to mark sent"); },
    });
    assert.deepEqual(result, outcome); assert.equal(posts, 1);
  }
});
