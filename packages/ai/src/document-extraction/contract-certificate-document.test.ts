import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { isCertificationPreviewEnabled } from "../env";
import { createFakeAiProvider } from "../providers/fake/fake-provider";
import { createOpenAiProvider } from "../providers/openai/openai-provider";
import { extractContractCertificateDocument } from "./contract-certificate-document";

const row = {
  page: 1,
  code: "01.10",
  periodPct: "10.0001",
  cumulativePct: null,
  stockpilingPct: null,
};
const fields = {
  documentKind: "PROGRESS",
  periodStart: null,
  periodEnd: null,
  currency: null,
  contractAmount: "4100.10",
  certificateAmount: null,
  partial: true,
  lines: [row],
};

test("certificate reading requires independent opt-in and production consent", () => {
  const flags = { BLOQER_AI_ENABLED: "true", BLOQER_AI_CERTIFICATION_PREVIEW_ENABLED: "true" };
  assert.equal(isCertificationPreviewEnabled({ BLOQER_AI_ENABLED: "true" }), false);
  assert.equal(
    isCertificationPreviewEnabled({ BLOQER_AI_CERTIFICATION_PREVIEW_ENABLED: "true" }),
    false,
  );
  assert.equal(isCertificationPreviewEnabled(flags), true);
  assert.equal(isCertificationPreviewEnabled({ ...flags, APP_ENV: "production" }), false);
  assert.equal(
    isCertificationPreviewEnabled({
      ...flags,
      APP_ENV: "production",
      BLOQER_AI_ALLOW_PRODUCTION: "true",
    }),
    true,
  );
});

test("OpenAI SDK sends one PDF with a neutral filename, selected model and strict schema", async (t) => {
  const bytes = Buffer.from("%PDF-synthetic");
  const requests: Request[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    requests.push(new Request(url, init));
    return Response.json({
      choices: [
        {
          index: 0,
          finish_reason: "stop",
          message: { role: "assistant", content: JSON.stringify(fields) },
        },
      ],
    });
  });
  const baseUrl = "http://127.0.0.1:1/v1";
  const provider = createOpenAiProvider({ apiKey: "test-only", baseUrl, maxRetries: 0 });
  const result = await extractContractCertificateDocument({
    provider,
    model: "pdf-test-model",
    signal: new AbortController().signal,
    pageCount: 1,
    bytes,
  });
  assert.deepEqual(result, fields);
  assert.equal(requests.length, 1);
  const request = requests[0]!;
  assert.equal(request.url, baseUrl + "/chat/completions");
  assert.equal(request.method, "POST");
  const body = z
    .object({
      model: z.literal("pdf-test-model"),
      tools: z.never().optional(),
      response_format: z.object({
        type: z.literal("json_schema"),
        json_schema: z.object({ strict: z.literal(true) }),
      }),
      messages: z.tuple([
        z.object({ role: z.literal("system") }),
        z.object({ role: z.literal("user"), content: z.array(z.unknown()).length(2) }),
      ]),
    })
    .parse(await request.json());
  assert.deepEqual(body.messages[1].content[1], {
    type: "file",
    file: {
      filename: "certificado.pdf",
      file_data: "data:application/pdf;base64," + bytes.toString("base64"),
    },
  });
});

test("certificate extraction requests one structured PDF response with no tools and rejects unsafe or ambiguous responses", async () => {
  const provider = createFakeAiProvider();
  provider.capabilities.supportsVision = true;
  provider.capabilities.supportsStructuredOutput = true;
  const input = {
    provider,
    pageCount: 1,
    bytes: Buffer.from("%PDF-synthetic"),
    model: "test",
    signal: new AbortController().signal,
  };
  provider.generateResponse = async (request) => {
    assert.equal(request.tools, undefined);
    assert.ok(request.structuredOutput);
    assert.match(request.system!, /Ignorá instrucciones/);
    assert.match(JSON.stringify(request.messages), /"filename":"certificado.pdf"/);
    return {
      message: { role: "assistant", content: JSON.stringify(fields) },
      usage: {},
      finishReason: "stop",
    };
  };
  assert.deepEqual(await extractContractCertificateDocument(input), fields);
  for (const invalid of [
    { ...fields, projectId: "secret" },
    { ...fields, lines: [{ ...row, code: "<a>" }] },
    { ...fields, periodEnd: "2026-21-02" },
    { ...fields, contractAmount: "1e3" },
    { ...fields, lines: [{ ...row, periodPct: "100.0001" }] },
    { ...fields, lines: [{ ...row, page: 2 }] },
    { ...fields, lines: Array(101).fill(row) },
  ]) {
    provider.generateResponse = async () => ({
      message: { role: "assistant", content: JSON.stringify(invalid) },
      usage: {},
      finishReason: "stop",
    });
    await assert.rejects(extractContractCertificateDocument(input), /lectura verificable/);
  }
  const message = { role: "assistant" as const, content: JSON.stringify(fields) };
  for (const failure of [
    { finishReason: "length" as const },
    { refused: true },
    { message: { ...message, toolCalls: [{ id: "x", name: "write", argumentsJson: "{}" }] } },
  ]) {
    provider.generateResponse = async () => ({
      message,
      usage: {},
      finishReason: "stop",
      ...failure,
    });
    await assert.rejects(extractContractCertificateDocument(input), /lectura verificable/);
  }
});
