import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakeAiProvider, getBloqerAiEnv } from "@bloqer/ai";
import { AiQuotaError } from "../ai/ai-quota-policy";
import { ServiceError, type ServiceContext } from "../types";
import { previewContractCertificateWithAi } from "./contract-certificate-ai.service";

const ctx: ServiceContext = {
  tenantId: "private-tenant",
  actorUserId: "private-user",
  companyId: "private-company",
  roles: ["OWNER"],
};
const input = {
  projectId: "11111111-1111-4111-8111-111111111111",
  certificationId: "22222222-2222-4222-8222-222222222222",
  expectedRevision: "2026-11-02T00:00:00.000Z",
  mimeType: "application/pdf" as const,
  consent: true as const,
  bytes: Uint8Array.from(Buffer.from("%PDF-1.7 synthetic fixture only")),
};
const line = { page: 1, code: "01.10", periodPct: "20", cumulativePct: "51", stockpilingPct: null };
const evidence = {
  documentKind: "PROGRESS",
  contractAmount: "100.02",
  certificateAmount: "10",
  currency: "USD",
  periodStart: "2026-10-01",
  periodEnd: "2026-10-31",
  partial: true,
  lines: [line],
};

function scenario(fields: unknown = evidence) {
  const calls: string[] = [];
  const provider = createFakeAiProvider();
  provider.capabilities.supportsVision = true;
  provider.capabilities.supportsStructuredOutput = true;
  provider.generateResponse = async (request) => {
    calls.push("provider");
    const requestText = JSON.stringify(request);
    assert.doesNotMatch(requestText, /private-|11111111-|22222222-|99\.01|01\.10/);
    return {
      message: { role: "assistant", content: JSON.stringify(fields) },
      finishReason: "stop",
      usage: {},
    };
  };
  const deps = {
    enabled: () => true,
    provider: () => provider,
    config: () => getBloqerAiEnv({}),
    validate: async () => {
      calls.push("validate");
      return 1;
    },
    reference: async () => {
      calls.push("reference");
      return {
        revision: input.expectedRevision,
        amount: "99.01",
        currency: "ARS",
        periodStart: "2026-11-01",
        periodEnd: "2026-11-30",
        rows: [{ code: "01.10", name: "private-name", previousPct: "30", periodPct: "19.99" }],
      };
    },
    admit: async () => {
      calls.push("admit");
    },
  };
  return { calls, deps };
}

test("certificate AI admits once, sends only synthetic PDF evidence and performs local comparisons", async () => {
  const { calls, deps } = scenario();
  const preview = await previewContractCertificateWithAi(input, ctx, deps);
  assert.deepEqual(calls, ["reference", "validate", "admit", "provider"]);
  assert.equal(preview.lines[0]!.name, "private-name");
  assert.match(preview.lines[0]!.issues.join(" "), /acumulado.*borrador/);
  assert.match(preview.warnings.join(" "), /parcial.*período.*moneda.*adjudicado/);
  assert.equal("proposedInput" in preview, false);
});

test("the optional certificate model only overrides the PDF request, preserving the general model", async () => {
  for (const override of ["  ", " certificate-model "]) {
    const { deps } = scenario();
    const config = getBloqerAiEnv({
      BLOQER_AI_MODEL: "general-model",
      BLOQER_AI_CERTIFICATION_MODEL: override,
    });
    const provider = deps.provider();
    const generate = provider.generateResponse.bind(provider);
    provider.generateResponse = (request) => {
      assert.equal(request.model, override.trim() || "general-model");
      return generate(request);
    };
    await previewContractCertificateWithAi(input, ctx, { ...deps, config: () => config });
    assert.equal(config.model, "general-model");
  }
});

test("potential stockpiling prevents all ordinary advance hints, including duplicated and unknown codes", async () => {
  const { deps } = scenario({
    ...evidence,
    lines: [{ ...line, stockpilingPct: "12.5" }, line, { ...line, code: "9.1" }],
  });
  const preview = await previewContractCertificateWithAi(input, ctx, deps);
  assert.equal(preview.hasStockpiling, true);
  assert.equal(preview.lines[0]!.stockpilingPct, "12.5");
  assert.ok(preview.lines.every((row) => row.periodPct === null && row.cumulativePct === null));
  assert.match(preview.lines[1]!.issues.join(" "), /repetido/);
  assert.match(preview.lines[2]!.issues.join(" "), /ausente/);
});

test("no quota or external call on denied gate, scope, consent, invalid file, stale draft or missing capabilities", async () => {
  const { calls, deps } = scenario();
  await assert.rejects(
    previewContractCertificateWithAi(input, ctx, { ...deps, enabled: () => false }),
  );
  await assert.rejects(
    previewContractCertificateWithAi(input, { ...ctx, roles: ["PROJECT_VIEWER"] }, deps),
  );
  await assert.rejects(
    previewContractCertificateWithAi({ ...input, consent: false }, ctx, deps),
  );
  await assert.rejects(
    previewContractCertificateWithAi({ ...input, bytes: new Uint8Array() }, ctx, deps),
  );
  assert.equal(calls.length, 0);
  await assert.rejects(
    previewContractCertificateWithAi(input, ctx, {
      ...deps,
      reference: async () => {
        throw new ServiceError("FORBIDDEN", "Scope");
      },
    }),
  );
  await assert.rejects(
    previewContractCertificateWithAi(
      { ...input, expectedRevision: "2026-11-01T00:00:00.000Z" },
      ctx,
      deps,
    ),
  );
  await assert.rejects(
    previewContractCertificateWithAi(input, ctx, {
      ...deps,
      validate: async () => {
        throw new Error("Invalid");
      },
    }),
  );
  deps.provider().capabilities.supportsVision = false;
  await assert.rejects(previewContractCertificateWithAi(input, ctx, deps));
  assert.ok(!calls.includes("admit") && !calls.includes("provider"));
});

test("quota exhaustion, unavailable storage and malformed responses never trigger automatic retries", async () => {
  for (const quota of [new AiQuotaError(), new AiQuotaError(45)]) {
    const { calls, deps } = scenario();
    await assert.rejects(
      previewContractCertificateWithAi(input, ctx, {
        ...deps,
        admit: async () => {
          throw quota;
        },
      }),
      AiQuotaError,
    );
    assert.ok(!calls.includes("provider"));
  }
  const { deps, calls } = scenario({ ...evidence, private: "invalid" });
  await assert.rejects(previewContractCertificateWithAi(input, ctx, deps));
  assert.deepEqual(calls, ["reference", "validate", "admit", "provider"]);
});
