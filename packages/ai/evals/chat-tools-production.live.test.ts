import assert from "node:assert/strict";
import { test } from "node:test";
import { getBloqerAiEnv } from "../src/env";
import { createOpenAiProvider } from "../src/providers/openai/openai-provider";
import type { AiGenerateRequest, AiToolCall } from "../src/types";

// Opt-in check for an unpromoted production build. Never invoke an actual Bloqer tool.
test(
  "the document model supports synthetic chat tools with and without streaming",
  { skip: process.env.BLOQER_CERTIFICATE_SYNTHETIC_LIVE !== "1" },
  async (t) => {
    assert.ok(process.env.VERCEL === "1" && process.env.VERCEL_ENV === "production");
    const env = getBloqerAiEnv();
    assert.ok(env.enabled && env.openaiApiKey && env.providerId === "openai");
    const baseUrl = "https://api.openai.com/v1";
    assert.ok(!process.env.BLOQER_AI_BASE_URL?.trim() || env.baseUrl?.replace(/\/$/, "") === baseUrl);
    const model = env.certificationModel ?? env.model;
    assert.ok(model === "gpt-6.1-terra", "Unexpected candidate model");
    const known = ["gpt-4.1-mini", "gpt-5.6-luna", model];
    t.diagnostic("Base model: " + (known.includes(env.model) ? env.model : "other"));
    const provider = createOpenAiProvider({ apiKey: env.openaiApiKey, baseUrl, maxRetries: 0 });
    const request: AiGenerateRequest = {
      model,
      messages: [{ role: "user", content: "Call the synthetic_echo tool once with value 42." }],
      tools: [{
        name: "synthetic_echo",
        description: "Echo a test number.",
        parameters: {
          type: "object",
          properties: { value: { type: "integer" } },
          required: ["value"],
          additionalProperties: false,
        },
      }],
      maxOutputTokens: 1024,
    };
    function verify(calls?: AiToolCall[]) {
      assert.ok(calls?.length === 1 && calls[0]?.name === "synthetic_echo");
      assert.ok(JSON.parse(calls[0].argumentsJson).value === 42);
    }
    for (const stream of [false, true]) {
      await t.test(stream ? "streaming" : "non-streaming", async () => {
        try {
          const input = { ...request, signal: AbortSignal.timeout(Math.min(env.timeoutMs, 55_000)) };
          if (!stream) return verify((await provider.generateResponse(input)).message.toolCalls);
          const result = await provider.streamResponse(input);
          for await (const event of result.stream) {
            if (event.type === "message_done") return verify(event.message.toolCalls);
          }
          assert.fail();
        } catch {
          throw new Error("Synthetic chat tool check failed. See sanitized provider status.");
        }
      });
    }
  },
);
