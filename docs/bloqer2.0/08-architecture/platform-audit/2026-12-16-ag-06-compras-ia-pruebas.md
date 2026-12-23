# Evidencia reproducible de Compras e IA · 16/12/2026

[Volver al informe](./2026-12-16-ag-06-compras-ia.md)

Se usaron las suites de integración del repositorio en PostgreSQL descartable local y los dobles de almacenamiento y mensajería del proyecto. Los 19 casos adicionales comprueban expectativas de control. Para los reenvíos manuales se simula una respuesta perdida repitiendo los mismos datos sin una clave común. El servicio actual tampoco puede distinguirlos de una compra idéntica intencional.

## Reproducción de los casos adicionales

Cada lote es independiente. Los bloques corresponden al final del `describe` principal de la suite enlazada, antes de su cierre. Se ejecutaron por separado con el filtro indicado, conservando los controles originales de identidad de base, inicialización y limpieza de cada suite. En particular, la preparación de un proveedor de prueba en WhatsApp y el caso de una sola obra activa en Campo dependen del aislamiento de cada lote. No ejecutar todo junto sobre una misma preparación.

El destino autorizado fue exclusivamente `bloqer_audit_documents_ci` en `127.0.0.1`, con `CI=true` y `BLOQER_AUDIT_LIVE=1`. Sin credenciales de servicios reales. El nombre **AG-CI** es un filtro local de Node. Esta evidencia no corresponde a una ejecución en CI. Los bloques son ejemplos de regresión para incorporar al corregir cada control. En la versión examinada fallan por los motivos de la sección 4 del informe. Los archivos ejecutables quedaron como al inicio de la auditoría.

## A · Compras, facturas y pagos

Desde `packages/services` sobre la base descartable verificada se ejecutó la siguiente selección.

```text
node --import tsx --test --test-reporter=spec --test-concurrency=1 --test-name-pattern="AG-CI" src/procurement/procurement-platform-audit.live.test.ts src/procurement/purchase-requests-audit.live.test.ts src/ap/ap-platform-audit.live.test.ts src/ap/document-intake.live.test.ts src/documents/document-access-audit.live.test.ts
```

### T01 y T02 · [procurement-platform-audit.live.test.ts](../../../../packages/services/src/procurement/procurement-platform-audit.live.test.ts)

<details>
<summary>Ver el caso aplicado a la suite de prueba</summary>

```ts
  it("AG-CI quotation attachment follows commercial visibility", async () => {
    const { buildStorageKey } = await import("@bloqer/storage");
    const { withSyntheticStorageObjects } = await import("../testing/storage-signing-fixture");
    const { getDocumentFileBytes } = await import("../documents/document.service");
    const s = await scope(), pr = await request(s, companyId, { quote: true });
    const q = await prisma.procurementQuote.findFirstOrThrow({ where: { tenantId, purchaseRequestId: pr.id } });
    const id = randomUUID(), storageKey = buildStorageKey(tenantId, s.projectId, id, "oferta.pdf");
    const bytes = Buffer.from("%PDF-1.7\nOferta de prueba ARS 123");
    await withSyntheticStorageObjects(async objects => {
      objects.set(storageKey, bytes);
      await prisma.documentAttachment.create({ data: {
        id, tenantId, companyId, uploadedBy: ownerId, originalFileName: "oferta.pdf", fileName: "oferta.pdf",
        mimeType: "application/pdf", sizeBytes: bytes.length, storageProvider: "R2", storageKey, status: "ACTIVE",
        projectId: s.projectId, linkedEntityType: "PROCUREMENT_QUOTE", linkedEntityId: q.id,
      } });
      try {
        assert.deepEqual((await getDocumentFileBytes(id, ctx)).body, bytes);
        const result = await getDocumentFileBytes(id, foreman).catch((error: unknown) => null);
        assert.equal(result?.body.equals(bytes) ?? false, false, "Foreman downloaded quotation bytes");
      } finally {
        await prisma.documentAttachment.delete({ where: { id } });
      }
    });
  });

  it("AG-CI replay of manual PO creation", async () => {
    const s = await scope();
    const input = createPurchaseOrderSchema.parse({
      projectId: s.projectId, supplierContactId: contactId, issueDate: "2026-12-15",
      lines: [{ wbsNodeId: s.wbsNodeId, description: "Material", quantity: "1", unitPrice: "10" }],
    });
    await createPurchaseOrder(input, ctx);
    await createPurchaseOrder(input, ctx);
    assert.equal(await prisma.purchaseOrder.count({ where: { tenantId, projectId: s.projectId } }), 1);
  });
```

</details>

### T03 y T04 · [purchase-requests-audit.live.test.ts](../../../../packages/services/src/procurement/purchase-requests-audit.live.test.ts)

<details>
<summary>Ver el caso aplicado a la suite de prueba</summary>

```ts
  it("AG-CI award rechecks company status", async () => {
    const s = await scope(), pr = await request(s, { submitted: true }), q = await quote(pr);
    await prisma.company.update({ where: { id: companyId }, data: { status: "INACTIVE" } });
    try {
      const result = await Promise.allSettled([selectProcurementQuoteAndCreatePo(q.id, ctx)]);
      assert.equal(await prisma.purchaseOrder.count({ where: { tenantId, projectId: s.projectId } }), 0);
      assert.equal(result[0]?.status, "rejected");
    } finally {
      await prisma.company.update({ where: { id: companyId }, data: { status: "ACTIVE" } });
    }
  });

  it("AG-CI replay of manual request creation", async () => {
    const s = await scope();
    await request(s);
    await request(s);
    assert.equal(await prisma.purchaseRequest.count({ where: { tenantId, projectId: s.projectId } }), 1);
  });
```

</details>

### T05 a T09 · [ap-platform-audit.live.test.ts](../../../../packages/services/src/ap/ap-platform-audit.live.test.ts)

<details>
<summary>Ver el caso aplicado a la suite de prueba</summary>

```ts
  it("AG-CI buyer and reader cannot combine into a cashier", async () => {
    const s = await issued();
    const where = { userId_tenantId: { tenantId, userId: actorId } };
    const pay = async (roles: ServiceContext["roles"]) => {
      await prisma.userMembership.update({ where, data: { roles } });
      return createPayment({ payableId: s.payable.id, accountId: arsAccountId, paymentDate: day,
        amount: "40", idempotencyKey: randomUUID(), reference: null }, { ...ctx, roles });
    };
    try {
      await assert.rejects(pay(["VIEWER"]), { code: "FORBIDDEN" });
      await assert.rejects(pay(["PROCUREMENT"]), { code: "FORBIDDEN" });
      const result = await Promise.allSettled([pay(["PROCUREMENT", "VIEWER"])]);
      const rows = await prisma.accountMovement.findMany({ where: { tenantId, accountId: arsAccountId, status: "CONFIRMED" } });
      assert.deepEqual(rows.map(row => row.amount.toString()), []);
      assert.equal(result[0]?.status, "rejected");
    } finally {
      await prisma.userMembership.update({ where, data: { roles: ctx.roles } });
    }
  });

  it("AG-CI partial payment retry with changed intent", async () => {
    const s = await issued();
    const input = { payableId: s.payable.id, accountId: arsAccountId, paymentDate: day,
      idempotencyKey: randomUUID(), reference: null };
    const partial = await createPayment({ ...input, amount: "40" }, ctx);
    assert.equal((await createPayment({ ...input, amount: "40" }, ctx)).id, partial.id);
    const [attempt] = await Promise.allSettled([createPayment({ ...input, payFullBalance: true }, ctx)]);
    if (attempt.status === "fulfilled") assert.equal(attempt.value.id, partial.id);
    assert.equal(await prisma.payment.count({ where: { tenantId, id: partial.id } }), 1);
    assert.equal(attempt.status, "rejected");
  });

  const manualInvoice = (price: string, rate = "0") => createSupplierInvoiceSchema.parse({
    projectId, supplierContactId: supplierId, issueDate: day, dueDate: "2026-12-05",
    currency: "ARS", invoiceLetter: "A", iibbPerceptionRate: rate,
    lines: [{ description: "Supplier invoice", quantity: "1", unitPrice: price, taxRate: "0", wbsNodeId: wbsId }],
  });

  it("AG-CI direct draft honors tax-inclusive threshold", async () => {
    const set = (value: string | null) => prisma.companyProcurementSettings.update({
      where: { companyId }, data: { purchaseRequestRequiredAboveArs: value },
    });
    await set("1000");
    try {
      const buyer: ServiceContext = { ...ctx, roles: ["PROCUREMENT"] };
      const [attempt] = await Promise.allSettled([createSupplierInvoice(manualInvoice("980", "3"), buyer)]);
      if (attempt.status === "fulfilled") {
        const row = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: attempt.value.id } });
        assert.equal(row.totalAmount.toFixed(2), "1009.40");
        await assert.rejects(issueSupplierInvoice(row.id, buyer), { code: "CONFLICT" });
      }
      assert.equal(attempt.status, "rejected");
    } finally { await set(null); }
  });

  it("AG-CI direct invoice authorization is current on issue", async () => {
    const buyer: ServiceContext = { ...ctx, roles: ["PROCUREMENT"] };
    const where = { companyId };
    const set = (value: string | null) => prisma.companyProcurementSettings.update({
      where, data: { purchaseRequestRequiredAboveArs: value },
    });
    await set("2000");
    let outcome: Promise<PromiseSettledResult<unknown>[]> | undefined;
    try {
      const draft = await createSupplierInvoice(manualInvoice("1500"), buyer);
      await prisma.$transaction(async tx => {
        const [blocker] = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid FROM projects WHERE id = ${projectId} FOR NO KEY UPDATE`;
        assert.ok(blocker);
        outcome = Promise.allSettled([issueSupplierInvoice(draft.id, buyer)]);
        const deadline = Date.now() + 8_000;
        while (true) {
          const [state] = await tx.$queryRaw<Array<{ waiting: boolean }>>`
            SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE ${blocker.pid} = ANY(pg_blocking_pids(pid))) AS waiting`;
          if (state?.waiting) break;
          assert.ok(Date.now() < deadline, "issue did not reach the project lock");
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        await tx.companyProcurementSettings.update({ where, data: { purchaseRequestRequiredAboveArs: "1000" } });
      }, { timeout: 15_000 });
      assert.ok(outcome);
      await outcome;
      assert.equal(await prisma.payable.count({ where: { tenantId, supplierInvoiceId: draft.id } }), 0);
    } finally { if (outcome) await outcome; await set(null); }
  });

  it("AG-CI replay of a manual supplier invoice draft without PO", async () => {
    const input = manualInvoice("120");
    const first = await createSupplierInvoice(input, ctx);
    const next = await createSupplierInvoice(input, ctx);
    assert.equal(first.id, next.id);
  });
```

</details>

### T10 · [document-intake.live.test.ts](../../../../packages/services/src/ap/document-intake.live.test.ts)

<details>
<summary>Ver el caso aplicado a la suite de prueba</summary>

```ts
  it("AG-CI intake editor revoked during ordinary web finalization", async () => {
    const item = await prepareDocumentIntake({ idempotencyKey: randomUUID() }, owner);
    const saved = await saveDocumentIntakeReview({ id: item.id, expectedVersion: 0, review: review() }, owner);
    await revokeWhileWaiting(item.id, () => finalizeDocumentIntake({ id: item.id, expectedVersion: saved.reviewVersion }, owner));
  });
```

</details>

### T11 · [document-access-audit.live.test.ts](../../../../packages/services/src/documents/document-access-audit.live.test.ts)

<details>
<summary>Ver el caso aplicado a la suite de prueba</summary>

```ts
  it("AG-CI WhatsApp duplicate guard after invoice attachment from web", async () => {
    const { checkReceiptDuplicate } = await import("../ap/whatsapp-invoice-access");
    await withSyntheticStorageObjects(async objects => {
      const bytes = Buffer.from("%PDF-1.7\nFACTURA DE PRUEBA WEB A WHATSAPP");
      const input = { ...invoiceUpload(invoiceA, projectId), sizeBytes: bytes.length };
      const first = await initiateDocumentUpload(input, owner);
      const pending = await prisma.documentAttachment.findUniqueOrThrow({ where: { id: first.documentId } });
      objects.set(pending.storageKey, bytes);
      await confirmDocumentUpload(first.documentId, owner);
      assert.deepEqual((await getDocumentFileBytes(first.documentId, owner)).body, bytes);
      const sha = createHash("sha256").update(bytes).digest("hex");
      const scope = { tenantId, companyId: companyA, projectId };
      await checkReceiptDuplicate(prisma, { ...scope, companyId: companyB }, sha);
      await assert.rejects(checkReceiptDuplicate(prisma, scope, sha), { code: "CONFLICT" });
    });
  });
```

</details>

## B · Recepción personal de WhatsApp

Desde `packages/services` sobre la base descartable verificada se ejecutó la siguiente selección.

```text
node --import tsx --test --test-reporter=spec --test-concurrency=1 --test-name-pattern="AG-CI" src/communications/whatsapp-link.live.test.ts
```

### T12 a T14 · [whatsapp-link.live.test.ts](../../../../packages/services/src/communications/whatsapp-link.live.test.ts)

<details>
<summary>Ver el caso aplicado a la suite de prueba</summary>

```ts
  it("AG-CI WhatsApp pending attachment stays private and interrupted deletion is retried", async t => {
    const actor = await employee(["OWNER"]), r = await pending(actor);
    await r.decide();
    const msg = mediaMessage(r.msg);
    await withSyntheticStorageObjects(async objects => simulateMedia(pdf, async () => {
      await sendMedia(msg);
      const row = await findReceipt(msg);
      const selection = { receiptId: row.id, projectId: null };
      assert.equal(objects.size, 1);
      const key = [...objects.keys()][0]!;
      const remove = objects.delete.bind(objects);
      let failed = false;
      objects.delete = (k: string) => {
        if (k === key && !failed) { failed = true; throw new Error("Synthetic storage failure"); }
        return remove(k);
      };
      await assert.rejects(openWhatsAppInvoice(selection, actor));
      assert.equal(failed, true);
      objects.delete = remove;
      const retry = await openWhatsAppInvoice(selection, actor);
      const notices = await prisma.notification.findMany({ where: { tenantId, linkedEntityId: retry.intakeId,
        recipientUserId: admin.actorUserId, type: "DOCUMENT_UPLOAD_CONFIRMED" } });
      t.diagnostic("other admin notifications=" + notices.length + ", contains synthetic name=" +
        Boolean(notices[0]?.body?.includes("WhatsApp-")) + ", staged file present=" + objects.has(key));
      assert.deepEqual([notices.length, objects.has(key)], [0, false]);
    }));
  });

  it("AG-CI WhatsApp discard retries interrupted deletion", async () => {
    const actor = await employee(["OWNER"]), r = await pending(actor);
    await r.decide();
    const msg = mediaMessage(r.msg);
    await withSyntheticStorageObjects(async objects => simulateMedia(pdf, async () => {
      await sendMedia(msg);
      const row = await findReceipt(msg);
      assert.equal(objects.size, 1);
      const remove = objects.delete.bind(objects);
      objects.delete = () => { throw new Error("Synthetic storage failure"); };
      await assert.rejects(discardWhatsAppInvoice(row.id, actor));
      objects.delete = remove;
      assert.ok((await findReceipt(msg)).discardedAt);
      await Promise.allSettled([discardWhatsAppInvoice(row.id, actor)]);
      assert.equal(objects.size, 0);
    }));
  });

  it("AG-CI full web to WhatsApp replay cannot create two supplier drafts", async t => {
    const { createSupplierInvoice } = await import("../ap/supplier-invoice.service");
    const { initiateDocumentUpload, confirmDocumentUpload } = await import("../documents/document.service");
    await prisma.contact.create({ data: { id: invoiceParty, tenantId, legalName: "Synthetic supplier", country: "AR", taxIdType: "CUIT", taxId: "30123456789" } });
    await prisma.contactRole.create({ data: { tenantId, contactId: invoiceParty, role: "SUPPLIER" } });
    await prisma.company.update({ where: { id: companyId }, data: { fiscalId: "30-11111111-2" } });
    const actor = await employee(["OWNER"]), r = await pending(actor);
    await r.decide();
    const msg = mediaMessage(r.msg);
    await withSyntheticStorageObjects(async objects => simulateMedia(pdf, async () => {
      const draft = await createSupplierInvoice({ projectId: null, supplierContactId: invoiceParty, currency: "ARS", invoiceLetter: "C",
        issueDate: "2026-11-30", dueDate: "2026-12-30", pricesIncludeTax: false, iibbPerceptionRate: "0",
        lines: [{ description: "SYNTHETIC", quantity: "1", unitPrice: "42", taxRate: "0", discountPct: "0", sortOrder: 0 }] }, actor);
      const first = await initiateDocumentUpload({ projectId: null, linkedEntityType: "SUPPLIER_INVOICE", linkedEntityId: draft.id,
        originalFileName: "respaldo.pdf", mimeType: "application/pdf", category: "INVOICE",
        idempotencyKey: randomUUID(), sizeBytes: pdf.length }, actor);
      const original = await prisma.documentAttachment.findUniqueOrThrow({ where: { id: first.documentId } });
      objects.set(original.storageKey, pdf);
      await confirmDocumentUpload(first.documentId, actor);
      const hash = (await prisma.documentAttachment.findUniqueOrThrow({ where: { id: first.documentId } })).contentSha256;
      await sendMedia(msg);
      const row = await findReceipt(msg);
      const [attempt] = await Promise.allSettled([(async () => {
        const { intakeId } = await openWhatsAppInvoice({ receiptId: row.id, projectId: null }, actor);
        await finalizeDocumentIntake(await reviewInvoice(intakeId, actor), actor);
      })()]);
      t.diagnostic("hash absent=" + (hash === null) + ", outcome=" + attempt.status);
      assert.equal(await prisma.payable.count({ where: { tenantId } }), 0);
      assert.equal(await prisma.supplierInvoice.count({ where: { tenantId, companyId, projectId: null, status: "DRAFT" } }), 1);
      assert.equal(attempt.status, "rejected");
    }));
  });
```

</details>

## C · Campo, facturación consolidada y descarga de originales

Desde `packages/services` sobre la base descartable verificada se ejecutó la siguiente selección.

```text
node --import tsx --test --test-reporter=spec --test-concurrency=1 --test-name-pattern="AG-CI" src/procurement/procurement-platform-audit.live.test.ts src/ap/document-intake.live.test.ts src/procurement/procurement-orders-audit.live.test.ts
```

### T15 · [procurement-platform-audit.live.test.ts](../../../../packages/services/src/procurement/procurement-platform-audit.live.test.ts)

<details>
<summary>Ver el caso aplicado a la suite de prueba</summary>

```ts
  it("AG-CI an AI Field response cannot replace a cancelled project with another one", async t => {
    const a = await scope(), b = await scope();
    await prisma.project.update({ where: { id: a.projectId }, data: { status: "CANCELLED" } });
    const registry = createDefaultBloqerAiToolRegistry();
    const lookup = (s: Scope) => registry.execute(buildAiExecutionContext({ service: ctx, currentProjectId: s.projectId }),
      { id: randomUUID(), name: "get_project_field_summary", argumentsJson: "{}" });
    const control = await lookup(b);
    assert.ok(!control.isError, control.content);
    assert.equal(JSON.parse(control.content).data.featuredProject?.id, b.projectId);
    const response = await lookup(a);
    if (!response.isError) {
      const { data, provenance } = JSON.parse(response.content);
      t.diagnostic("source A=" + (provenance?.entityId === a.projectId) + ", featured B=" + (data.featuredProject?.id === b.projectId));
      assert.notEqual(data.featuredProject?.id, b.projectId);
    }
  });
```

</details>

### T16 · [document-intake.live.test.ts](../../../../packages/services/src/ap/document-intake.live.test.ts)

<details>
<summary>Ver el caso aplicado a la suite de prueba</summary>

```ts
  it("AG-CI AP disabled suspends download of an ordinary pending intake", async () => {
    const { getDocumentDownloadUrl } = await import("../documents/document.service");
    await withSyntheticStorageObjects(async objects => {
      const bytes = Buffer.from("%PDF-1.7\nSYNTHETIC INTAKE ORIGINAL");
      const source = { originalFileName: "original.pdf", mimeType: "application/pdf" as const, sizeBytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex") };
      const item = await prepareDocumentIntake({ idempotencyKey: randomUUID(), source }, owner);
      const pending = await prisma.documentAttachment.findUniqueOrThrow({ where: { id: item.source!.id } });
      objects.set(pending.storageKey, bytes);
      await confirmDocumentIntakeSource(item.id, owner);
      assert.ok(await getDocumentDownloadUrl(pending.id, owner));
      const gate = await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "AP", isEnabled: false } });
      try {
        await assert.rejects(getDocumentIntake(item.id, owner));
        await assert.rejects(getDocumentDownloadUrl(pending.id, owner));
      } finally { await prisma.tenantModuleSetting.delete({ where: { id: gate.id } }); }
    });
  });
```

</details>

### T17 · [procurement-orders-audit.live.test.ts](../../../../packages/services/src/procurement/procurement-orders-audit.live.test.ts)

<details>
<summary>Ver el caso aplicado a la suite de prueba</summary>

```ts
  it("AG-CI pending counter considers coverage from a consolidated invoice", async t => {
    const { getMyFieldPendingCounts } = await import("../field/field-pending.service");
    const s = await scope(), orders = [await order(s), await order(s)];
    for (const po of orders) await confirmPurchaseReceipt((await draft(po, ["1"])).id, ctx);
    const pending = async () => (await getMyFieldPendingCounts(ctx, { projectId: s.projectId })).purchaseOrdersToInvoice;
    assert.equal(await pending(), 2);
    const account = await createTreasuryAccount(createTreasuryAccountSchema.parse({
      name: "Synthetic cash", type: "CASH", currency: "ARS", openingBalance: "500",
    }), ctx);
    await createProjectOrderInvoice(s.projectId, {
      idempotencyKey: randomUUID(), supplierContactId: contactId, issueDate: date, dueDate: date,
      invoiceLetter: "A", iibbPerceptionRate: "0", reviewedTotal: "20.00",
      allocations: orders.map(po => ({ purchaseOrderId: po.id, perceptionAmount: "0.00" })),
      lines: orders.map(po => ({ purchaseOrderId: po.id, purchaseOrderLineId: po.lines[0]!.id, quantity: "1" })),
      payNow: { accountId: account.id, paymentDate: date, payFullBalance: true, idempotencyKey: randomUUID(), reference: null },
    }, ctx);
    const totals = await Promise.all(orders.map(po => getPurchaseOrderBillingSummary(po.id, ctx)));
    t.diagnostic("order balances=" + totals.map(row => row.pendingToInvoice).join(",") + ", pending=" + await pending());
    assert.ok(totals.every(row => row.hasIssuedConsolidatedInvoice));
    assert.equal(await pending(), 0);
  });
```

</details>

## D · Exportaciones y versión aprobada

Desde `packages/services` sobre la base descartable verificada se ejecutó la siguiente selección.

```text
node --import tsx --test --test-reporter=spec --test-concurrency=1 --test-name-pattern="AG-CI" src/procurement/procurement-platform-audit.live.test.ts src/procurement/procurement-orders-audit.live.test.ts
```

### T18 · [procurement-platform-audit.live.test.ts](../../../../packages/services/src/procurement/procurement-platform-audit.live.test.ts)

<details>
<summary>Ver el caso aplicado a la suite de prueba</summary>

```ts
  it("AG-CI consolidated exports distinguish equal numbers from both companies", async t => {
    const { buildProjectOperationalListExport } = await import("../report-exports/operational-list-export.service");
    const s = await scope(), global = { ...ctx, companyId: null, actorUserId: globalOwnerId };
    const a = await po(s);
    await po(s, { company: otherCompanyId, documentNumber: a.number });
    const sc = await request(s);
    await request(s, otherCompanyId, { documentNumber: sc.number });
    const flags: boolean[] = [];
    for (const kind of ["purchase-requests", "purchase-orders"] as const) {
      const result = await buildProjectOperationalListExport(s.projectId, kind, {}, global);
      assert.equal(result.rows.length, 2);
      const companies = new Set(result.rows.map(row => row.company).filter(Boolean));
      t.diagnostic(kind + ": numbers=" + result.rows.map(x => x.code).join(",") + ", companies=" + companies.size);
      flags.push(companies.size === 2 && result.columns.some(c => c.key === "company"));
    }
    assert.deepEqual(flags, [true, true]);
  });
```

</details>

### T19 · [procurement-orders-audit.live.test.ts](../../../../packages/services/src/procurement/procurement-orders-audit.live.test.ts)

<details>
<summary>Ver el caso aplicado a la suite de prueba</summary>

```ts
  it("AG-CI approving the displayed PO cannot commit a later edit", async t => {
    const { authorizeAndCommitPurchaseOrder } = await import("./purchase-order-workflow.service");
    const s = await scope(), input = directInput(s);
    const saved = await createPurchaseOrder(input, ctx);
    const settings = await prisma.companyProcurementSettings.update({ where: { companyId }, data: { allowAuthorizeAndCommit: true } });
    const observed = await getPurchaseOrderById(saved.id, global);
    const edited = await updatePurchaseOrder(saved.id, { lines: [{ ...input.lines[0]!, id: saved.lines[0]!.id, quantity: "2" }] }, ctx);
    assert.notEqual(observed.totalAmount, edited.totalAmount);
    const [outcome] = await Promise.allSettled([authorizeAndCommitPurchaseOrder(observed.id, global)]);
    const after = await getPurchaseOrderById(saved.id, global);
    t.diagnostic("allow=" + settings.allowAuthorizeAndCommit + ", reviewed=" + observed.totalAmount + ", current=" + after.totalAmount + ", status=" + after.status);
    assert.equal(outcome.status, "rejected");
    assert.equal(after.status, "DRAFT");
  });
```

</details>

## Selección de pruebas existentes

Los listados identifican la selección exacta de archivos. La única ruta con un patrón global es el paquete de IA. Se ejecutó cada grupo con el cargador `tsx` y `node --test --test-reporter=spec`, con concurrencia dos para las pruebas de componentes y lógica. Las suites SQL se ejecutaron en serie con el entorno aislado de la sección anterior. Las cifras se detallan en el [informe](./2026-12-16-ag-06-compras-ia.md).

### Lotes de integración

**185 casos.** Con `BLOQER_AI_LIVE_DB=1` y `BLOQER_D111_RESTORE_TENANT_WIDE=1` para el control de aislamiento SQL local. Desde `packages/services`.

- [src/ai/live-isolation.test.ts](../../../../packages/services/src/ai/live-isolation.test.ts)
- [src/ai/d111-scoped-live.test.ts](../../../../packages/services/src/ai/d111-scoped-live.test.ts)
- [src/procurement/procurement-platform-audit.live.test.ts](../../../../packages/services/src/procurement/procurement-platform-audit.live.test.ts)
- [src/procurement/procurement-orders-audit.live.test.ts](../../../../packages/services/src/procurement/procurement-orders-audit.live.test.ts)
- [src/procurement/purchase-requests-audit.live.test.ts](../../../../packages/services/src/procurement/purchase-requests-audit.live.test.ts)

**173 casos.** Desde `packages/services`.

- [src/procurement/supplier-quote-invitation.live.test.ts](../../../../packages/services/src/procurement/supplier-quote-invitation.live.test.ts)
- [src/procurement/purchase-order-closure.live.test.ts](../../../../packages/services/src/procurement/purchase-order-closure.live.test.ts)
- [src/procurement/purchase-order-budget-balance.live.test.ts](../../../../packages/services/src/procurement/purchase-order-budget-balance.live.test.ts)
- [src/ap/ap-platform-audit.live.test.ts](../../../../packages/services/src/ap/ap-platform-audit.live.test.ts)
- [src/ap/document-intake.live.test.ts](../../../../packages/services/src/ap/document-intake.live.test.ts)
- [src/documents/document-access-audit.live.test.ts](../../../../packages/services/src/documents/document-access-audit.live.test.ts)
- [src/ai/ai-quota.live.test.ts](../../../../packages/services/src/ai/ai-quota.live.test.ts)
- [src/communications/whatsapp-link.live.test.ts](../../../../packages/services/src/communications/whatsapp-link.live.test.ts)
- [src/communications/whatsapp-delivery.live.test.ts](../../../../packages/services/src/communications/whatsapp-delivery.live.test.ts)

**128 casos.** Desde `packages/services`.

- [src/budget/budget-audit.live.test.ts](../../../../packages/services/src/budget/budget-audit.live.test.ts)
- [src/contact/contact.audit.live.test.ts](../../../../packages/services/src/contact/contact.audit.live.test.ts)
- [src/materials/planning-boards-audit.live.test.ts](../../../../packages/services/src/materials/planning-boards-audit.live.test.ts)
- [src/inventory/inventory-audit.live.test.ts](../../../../packages/services/src/inventory/inventory-audit.live.test.ts)
- [src/inventory/product-unit-audit.live.test.ts](../../../../packages/services/src/inventory/product-unit-audit.live.test.ts)
- [src/inventory-reports/inventory-reports-audit.live.test.ts](../../../../packages/services/src/inventory-reports/inventory-reports-audit.live.test.ts)
- [src/treasury/treasury-platform-audit.live.test.ts](../../../../packages/services/src/treasury/treasury-platform-audit.live.test.ts)
- [src/reports/operational-reports-audit.live.test.ts](../../../../packages/services/src/reports/operational-reports-audit.live.test.ts)

En `packages/database` también se ejecutó `node --test --test-reporter=spec scripts/whatsapp-schema-verification.test.mjs` con `BLOQER_DEPLOYMENT_SCHEMA_TEST=1` en la misma base. Cuatro casos validan el contrato y uno el esquema SQL local existente.

### Componentes, servicios y librerías

<details>
<summary>packages/services · 176 archivos</summary>

```text
src/accounting/accounting-ar-ap-cancel-atomic.test.ts
src/accounting/accounting-auto-draft-failure.test.ts
src/accounting/accounting-cancel-sync.test.ts
src/accounting/accounting-coa-template.test.ts
src/accounting/accounting-date.test.ts
src/accounting/accounting-invoice-journal-lines.test.ts
src/accounting/accounting-natural-balance.test.ts
src/accounting/accounting-platform-audit.test.ts
src/accounting/accounting-sourced-lock.test.ts
src/accounting/accounting-suggestion-gl-override.test.ts
src/accounting/treasury-gl-account-hint.test.ts
src/ai/ai-quota-policy.test.ts
src/ai/context-isolation.test.ts
src/ai/prompt-injection.test.ts
src/ai/read-only.test.ts
src/ai/registry.test.ts
src/ai/zero-trust-access.test.ts
src/ap/ap-platform-audit.test.ts
src/ap/company-document-access.test.ts
src/ap/intake-fiscal-reference.test.ts
src/ap/multi-order-invoice-demo.test.ts
src/ap/payable-cancel-guards.test.ts
src/ap/payables-field.test.ts
src/ap/register-supplier-advance.test.ts
src/ap/supplier-invoice-cancel-guards.test.ts
src/ap/supplier-invoice-document-preview.test.ts
src/ap/supplier-invoice-from-po-pure.test.ts
src/ap/supplier-invoice-list-status.test.ts
src/ap/supplier-invoice-po-reconciliation.test.ts
src/auth/credentials-auth.pure.test.ts
src/budget/approved-budget-edits.test.ts
src/budget/apu-display.test.ts
src/budget/apu-entry.test.ts
src/budget/budget-approve-unique.test.ts
src/budget/budget-apu-calc.test.ts
src/budget/budget-calc.financial.test.ts
src/budget/budget-import-pure.test.ts
src/budget/budget-sale-calc.test.ts
src/budget/budget-summary-kpis.test.ts
src/budget/budget-wbs-export.test.ts
src/budget/budget-wbs-mutations.test.ts
src/budget/cost-analysis-persistence.test.ts
src/budget/cost-item-certified-qty.test.ts
src/budget/pick-principal-budget.test.ts
src/budget/sum-contractual-budgets.test.ts
src/budget/wbs-code-rules.test.ts
src/budget/wbs-codes.test.ts
src/budget/wbs-import-code-fix.test.ts
src/budget/wbs-metrics.test.ts
src/budget/wbs-spreadsheet-parser.test.ts
src/communications/whatsapp-approval-api.test.ts
src/communications/whatsapp-cloud-api.test.ts
src/communications/whatsapp-credentials.test.ts
src/communications/whatsapp-inbound-message.test.ts
src/communications/whatsapp-inbound-policy.test.ts
src/communications/whatsapp-invoice-media.test.ts
src/communications/whatsapp-purchase-order-api.test.ts
src/communications/whatsapp-webhook.test.ts
src/company/company-resolve.test.ts
src/contact/assert-contact-role.test.ts
src/contact/contact-audit.test.ts
src/contact/contact-profile-schema.test.ts
src/contact/create-contact-schema.test.ts
src/cost-control/comparison-currency.test.ts
src/cost-control/cost-control-pct.test.ts
src/cost-control/cost-exposure.test.ts
src/cost-control/cost-type-slice.test.ts
src/cost-control/cost-type.test.ts
src/cost-control/project-accrued-aggregation.test.ts
src/cost-control/wbs-progress-summary.test.ts
src/documents/content-disposition.test.ts
src/documents/document-delete-policy.test.ts
src/documents/document-delivery-index-pure.test.ts
src/documents/document-delivery-index.service.test.ts
src/documents/document-folder-isolation.test.ts
src/documents/document-integrity.test.ts
src/documents/document-presign.test.ts
src/documents/document-recovery.test.ts
src/documents/sniff-upload-content.test.ts
src/documents/storage-key.test.ts
src/finance/calc-line-money.test.ts
src/finance/company-fiscal-notes.test.ts
src/finance/discount-pct-string.test.ts
src/finance/finance-access.d056.test.ts
src/finance/finance-corporate-kpis.test.ts
src/finance/finance-management-brief.test.ts
src/finance/financial-trace.service.test.ts
src/finance/invoice-line-money.test.ts
src/finance/invoice-tax-guards.test.ts
src/finance/money-decimal.test.ts
src/finance/money-nonneg-validators.test.ts
src/finance/obligation-balance.test.ts
src/finance/obligation-date.test.ts
src/finance/obligation-read-integrity.test.ts
src/finance/obligation-stored-status.test.ts
src/finance/optimistic-lock.test.ts
src/finance/overhead-period-freeze.test.ts
src/finance/pagination.test.ts
src/finance/payable-list-filters.test.ts
src/finance/payment-collection-access.test.ts
src/finance/period-lock-assert.test.ts
src/finance/period-lock.test.ts
src/finance/project-lifecycle-interleaving.test.ts
src/finance/project-overhead-period.test.ts
src/finance/register-transaction-scope.test.ts
src/idempotency/idempotency.test.ts
src/inventory/consumption-warehouse-scope.test.ts
src/inventory/inventory-movement-cost.test.ts
src/inventory/inventory-scope.test.ts
src/inventory/jobsite-log-material-wbs.test.ts
src/inventory/product-unit.test.ts
src/materials/material-commitment-pure.test.ts
src/materials/materials-field.test.ts
src/materials/project-materials-board.service.test.ts
src/membership/membership-session.test.ts
src/procurement/assert-company-project-scope.test.ts
src/procurement/authorize-and-commit-po.test.ts
src/procurement/create-purchase-request-schema.test.ts
src/procurement/procurement-access.test.ts
src/procurement/procurement-budget-baseline.test.ts
src/procurement/procurement-fixture-guard.test.ts
src/procurement/procurement-order-scope.test.ts
src/procurement/procurement-overdue-alerts.test.ts
src/procurement/procurement-policy.test.ts
src/procurement/procurement-project-cancellation-race.test.ts
src/procurement/procurement-quote-document.test.ts
src/procurement/procurement-search.test.ts
src/procurement/procurement-supplier-options.test.ts
src/procurement/purchase-order-approval-policy.test.ts
src/procurement/purchase-order-availability.test.ts
src/procurement/purchase-order-calc.service.test.ts
src/procurement/purchase-order-closure-calc.test.ts
src/procurement/purchase-order-company.test.ts
src/procurement/purchase-order-document.test.ts
src/procurement/purchase-receipt-availability.test.ts
src/procurement/purchase-receipt-document.test.ts
src/procurement/purchase-receipt-guards.test.ts
src/procurement/purchase-request-audio.test.ts
src/procurement/purchase-request-list-enrichment.test.ts
src/procurement/purchase-request-return-guards.test.ts
src/procurement/purchase-variance.test.ts
src/procurement/quote-request-access.test.ts
src/procurement/quote-validity.test.ts
src/procurement/supplier-quote-invitation.test.ts
src/procurement/three-way-match-pure.test.ts
src/project-finance/project-cash-access.test.ts
src/project-finance/project-finance-layers.test.ts
src/report-exports/csv-export.test.ts
src/report-exports/operational-list-export.test.ts
src/report-exports/project-progress-export.test.ts
src/report-exports/report-export-filters.test.ts
src/report-exports/report-export-valuation.test.ts
src/reports/budget-variance.test.ts
src/reports/certification-physical-pct.test.ts
src/reports/gg-wbs-detect.test.ts
src/reports/project-progress.test.ts
src/reports/project-supplier-report-pure.test.ts
src/reports/report-hub-access.test.ts
src/reports/report-month-projection.test.ts
src/reports/supplier-delivery-evidence.test.ts
src/security/access.aggregate.d111.test.ts
src/security/access.d111.test.ts
src/security/finance-tenant-isolation.test.ts
src/security/project-access-isolation.test.ts
src/tenant-modules/tenant-module-gate.test.ts
src/treasury-reports/cash-position-amounts.test.ts
src/treasury-reports/movement-document-ref.test.ts
src/treasury-reports/movement-report-audit.test.ts
src/treasury/account-movement-cancel-guards.test.ts
src/treasury/balance.service.test.ts
src/treasury/bank-reconciliation-open-unique.test.ts
src/treasury/bank-statement-csv-parser.test.ts
src/treasury/bank-statement-ofx-parser.test.ts
src/treasury/internal-transfer-legs.test.ts
src/treasury/treasury-account-opening-company.test.ts
src/treasury/treasury-currency-guards.test.ts
```

</details>

<details>
<summary>apps/web · 94 archivos</summary>

```text
components/layout/sidebar-preference.test.ts
components/ui/decimal-input-draft.test.ts
components/ui/detail-field-grid.test.ts
components/ui/process-stepper.test.ts
features/ap/components/document-intake-matches.test.ts
features/ap/components/whatsapp-invoice-inbox.test.ts
features/ap/lib/ap-payee-options.test.ts
features/ap/lib/invoice-device-vault.test.ts
features/ap/lib/supplier-invoice-device-route.test.ts
features/ap/lib/supplier-invoice-document-prefill.test.ts
features/ap/lib/supplier-invoice-document-review.test.ts
features/ap/lib/supplier-invoice-document-route.test.ts
features/ap/lib/supplier-invoice-document-ui.test.ts
features/ap/lib/supplier-invoice-draft-creation.test.ts
features/ap/lib/supplier-invoice-draft-submission.test.ts
features/bloqer-ai/lib/chat-context-route.test.ts
features/bloqer-ai/lib/chat-history.test.ts
features/bloqer-ai/lib/invoice-chat-delivery.test.ts
features/bloqer-ai/lib/invoice-intent.test.ts
features/bloqer-ai/lib/procurement-chat.test.ts
features/bloqer-ai/lib/safe-ai-content.test.ts
features/bloqer-ai/lib/use-chat-session-guard.test.ts
features/communications/whatsapp-link-panel.test.ts
features/cost-control/lib/cost-control-views.test.ts
features/cost-control/lib/planning-export-routes.test.ts
features/directory/lib/directory-contracts.test.ts
features/documents/lib/client-upload-document.test.ts
features/documents/lib/document-file-utils.test.ts
features/documents/lib/document-history-route.test.ts
features/documents/lib/document-revalidate-paths.test.ts
features/documents/lib/linked-entity-label.test.ts
features/documents/lib/pending-entity-evidence-recovery.test.ts
features/documents/lib/project-document-library.test.ts
features/documents/lib/upload-pending-entity-evidence.test.ts
features/finance/lib/finance-review-alerts.test.ts
features/finance/lib/financial-actions.test.ts
features/finance/lib/financial-interactions.test.ts
features/finance/lib/fiscal-note-actions.test.ts
features/help/lib/catalog-integrity.test.ts
features/help/lib/catalog.test.ts
features/help/lib/help-navigation.test.ts
features/help/lib/search-audit.test.ts
features/help/lib/search-probe.test.ts
features/help/lib/search-safety.test.ts
features/inventory/lib/inventory-interactions.test.ts
features/procurement/lib/direct-order-entry.test.ts
features/procurement/lib/matches-list-status-filter.test.ts
features/procurement/lib/procurement-actions.test.ts
features/procurement/lib/procurement-interactions.test.ts
features/procurement/lib/procurement-read-views.test.ts
features/procurement/lib/purchase-delivery-overdue.test.ts
features/procurement/lib/purchase-order-document-route.test.ts
features/procurement/lib/purchase-order-entry.test.ts
features/procurement/lib/purchase-request-audio-route.test.ts
features/procurement/lib/purchase-request-award-selection.test.ts
features/procurement/lib/purchase-request-form-lines.test.ts
features/procurement/lib/quote-document-mapping.test.ts
features/procurement/lib/quote-document-route.test.ts
features/procurement/lib/quote-line-edit-values.test.ts
features/procurement/lib/receipt-create-callback.test.ts
features/procurement/lib/receipt-create-composer.test.ts
features/procurement/lib/receipt-document-mapping.test.ts
features/procurement/lib/receipt-document-route.test.ts
features/reports/project-operational-export-routes.test.ts
features/reports/report-download.test.ts
features/reports/report-navigation.test.ts
features/treasury-reports/lib/cash-flow-period-label.test.ts
lib/active-tenant.test.ts
lib/ai-rate-limit.test.ts
lib/ai-request-origin.test.ts
lib/auth-callback-url.test.ts
lib/breadcrumb-override-context.test.ts
lib/certification-ar-invalidation.test.ts
lib/cron-request.test.ts
lib/field-nav.test.ts
lib/field-pending-empty-cta.test.ts
lib/format-relative.test.ts
lib/global-workspace-nav.test.ts
lib/last-project-cookie.test.ts
lib/legacy-project-creation-routes.test.ts
lib/list-view-mode.test.ts
lib/middleware-session.test.ts
lib/notification-approval-action-label.test.ts
lib/pending-count-badge.test.ts
lib/pending-inbox-count-context.test.ts
lib/platform-audit-filters.test.ts
lib/project-shell-context.test.ts
lib/revalidate-project-paths.test.ts
lib/safe-action-href.test.ts
lib/searchable-options.test.ts
lib/shell-breadcrumb.test.ts
lib/shell-navigation.test.ts
lib/viewport-hint-cookie.test.ts
lib/workspace-navigation-parity.test.ts
```

</details>

<details>
<summary>packages/domain · 11 archivos</summary>

```text
src/ap/invoice-supplier-match.test.ts
src/budget/wbs-incidence.test.ts
src/budget/wbs-table-columns.test.ts
src/documents/folder-rules.test.ts
src/finance/document-classification.test.ts
src/finance/iva-rates.test.ts
src/finance/suggest-invoice-letter.test.ts
src/notifications/email-categories.test.ts
src/permissions/matrix-d056.test.ts
src/permissions/matrix-overview.test.ts
src/procurement/process-steps.test.ts
```

</details>

<details>
<summary>packages/validators · 15 archivos</summary>

```text
src/budget.test.ts
src/certification-inputs.test.ts
src/company-procurement-settings.test.ts
src/credentials-auth.test.ts
src/documents-cad.test.ts
src/inventory-inputs.test.ts
src/invoice-tax-inputs.test.ts
src/money-unit-price.test.ts
src/procurement-input.test.ts
src/project.test.ts
src/purchase-request-award.test.ts
src/purchase-request-inputs.test.ts
src/report-email.test.ts
src/subcontracts-inputs.test.ts
src/tenant-settings.test.ts
```

</details>

<details>
<summary>packages/utils · 9 archivos</summary>

```text
src/calendar-date.test.ts
src/date-format.test.ts
src/document-tax-totals.test.ts
src/line-amounts.test.ts
src/money.test.ts
src/rich-note.test.ts
src/sort-tree-order.test.ts
src/tax-inclusive.test.ts
src/timezones.test.ts
```

</details>

<details>
<summary>packages/auth · 3 archivos</summary>

```text
src/google-email-verification.test.ts
src/recent-authentication.test.ts
src/session-password-epoch.test.ts
```

</details>

En `packages/ai` se seleccionó `src/**/*.test.ts`. En `packages/report-pdf` se seleccionaron `src/operational-list-pdf-layout.test.tsx` y `src/purchase-order-pdf-export.test.tsx`.

### Confirmación de integridad del árbol

Tras retirar los bloques, los SHA-256 de los siete archivos de prueba coincidieron con los tomados antes de agregarlos. Los valores corresponden al contenido local anterior a este diagnóstico.

| Suite | SHA-256 |
| --- | --- |
| procurement-platform-audit.live.test.ts | `D13E1AE93FA119F3B2E030303AF3E560C985CC98A7D11A694F0A2778037D4D46` |
| purchase-requests-audit.live.test.ts | `BF2A9DA29AB8E0D27DB82C08907FF40C63092AB2FB1DBC50C1BAB73939F64DF4` |
| ap-platform-audit.live.test.ts | `3F9107A37D9CF6D04E656C43DF7CCA063574C5A4E4CF036542DEB912B6A222E9` |
| document-intake.live.test.ts | `9181B8B9038122E047932461C1DC61E76B17F48FA6C560352719E7C4A9E98CCD` |
| document-access-audit.live.test.ts | `A4819627C79660ACD918AFE9A5B03B1365EBF9AAC62EF8BF24768ABA5A8D87BD` |
| whatsapp-link.live.test.ts | `6CC01EED68D1AD0AD6CD2643ED3E545893D4CEFA49E8DAB18669178936BC0F1F` |
| procurement-orders-audit.live.test.ts | `64B2732AF3ECB41DF51846014292C689790C42017E563542C6356C4121FB3984` |
