# Compras e IA · Evidencia local del 17/12/2026

[Informe de la auditoría final](./2026-12-17-ag-06-auditoria-final-compras-ia.md) · `main 1995294a` más cambios locales. Los resultados describen esta revisión del código.

## Regresión existente

Node 22.23.2 con `node --test --test-reporter=spec` y el cargador local de `tsx`. En cada paquete se enumeraron los archivos por separado. La concurrencia fue dos en las pruebas sin base y uno en cada lote de integración, en serie. La variable `CI` permite el destino de prueba en este equipo. No hubo ejecución en CI remoto.

| Área | Archivos | Pasaron | Fallaron |
| --- | ---: | ---: | ---: |
| Servicios TS y pruebas de servidor MTS | 249 + 3 | 2.225 + 32 | 0 |
| Web TS y transporte de servidor MJS | 126 + 1 | 933 + 3 | 1 |
| Dominio, validadores, utilidades, autenticación | 11 + 15 + 9 + 3 | 117 + 77 + 86 + 10 | 0 |
| IA | 17 | 88 | 0 |
| PDF TS y TSX | 2 + 8 | 4 + 28 | 0 |
| SQL de operaciones, facturas, documentos y canales | 12 | 392 | 0 |
| SQL de módulos relacionados | 15 | 237 | 0 |
| SQL de aislamiento y membresías | 3 | 34 | 0 |
| [Esquema WhatsApp](../../../../packages/database/scripts/whatsapp-schema-verification.test.mjs) | 1 | 5 | 0 |
| **Total** | | **4.271** | **1** |

**Selección sin base.** Todos los `*.test.ts` de `src` en services, ai, auth, domain, validators, utils y report-pdf, más `*.test.tsx` en report-pdf y `*.test.mts` en services con condición `react-server`. Se separaron los nombres con `live.` y `live-isolation`. En web, `components`, `features`, `hooks` y `lib` con `*.test.ts` y el caso de `*.test.mjs` con `react-server`. Para paquetes sin tsx propio se usó el cargador de services. Se verificó que la selección contiene todos los archivos unitarios del [anexo anterior](./2026-12-16-ag-06-compras-ia-pruebas.md#selección-de-pruebas-existentes).

**SQL.** En cada lote se contrastaron base, usuario de prueba y dirección efectiva con `current_database()`, `current_user` e `inet_server_addr()`. Se usó exclusivamente `bloqer_audit_documents_ci` en `127.0.0.1`, con las dos URL explícitas y [comprobaciones del repositorio](../../../../packages/services/src/testing/audit-fixture.ts). Sin datos ni credenciales de clientes. Se activaron `BLOQER_AUDIT_LIVE=1`, `BLOQER_AUDIT_TEST_DATABASE=bloqer_audit_documents_ci` y `CI=true`. La prueba de esquema usa `BLOQER_DEPLOYMENT_SCHEMA_TEST=1` y sólo lee el esquema ya disponible. El último lote usa además `BLOQER_AI_LIVE_DB=1` y `BLOQER_D111_RESTORE_TENANT_WIDE=1` para los datos ficticios. Los nombres históricos de algunas pruebas mencionan Neon. El destino efectivo fue el servidor local.

<details>
<summary>Lote 1 · 12 archivos SQL</summary>

- [src/procurement/procurement-platform-audit.live.test.ts](../../../../packages/services/src/procurement/procurement-platform-audit.live.test.ts)
- [src/procurement/procurement-orders-audit.live.test.ts](../../../../packages/services/src/procurement/procurement-orders-audit.live.test.ts)
- [src/procurement/purchase-requests-audit.live.test.ts](../../../../packages/services/src/procurement/purchase-requests-audit.live.test.ts)
- [src/procurement/supplier-quote-invitation.live.test.ts](../../../../packages/services/src/procurement/supplier-quote-invitation.live.test.ts)
- [src/procurement/purchase-order-closure.live.test.ts](../../../../packages/services/src/procurement/purchase-order-closure.live.test.ts)
- [src/procurement/purchase-order-budget-balance.live.test.ts](../../../../packages/services/src/procurement/purchase-order-budget-balance.live.test.ts)
- [src/ap/ap-platform-audit.live.test.ts](../../../../packages/services/src/ap/ap-platform-audit.live.test.ts)
- [src/ap/document-intake.live.test.ts](../../../../packages/services/src/ap/document-intake.live.test.ts)
- [src/documents/document-access-audit.live.test.ts](../../../../packages/services/src/documents/document-access-audit.live.test.ts)
- [src/ai/ai-quota.live.test.ts](../../../../packages/services/src/ai/ai-quota.live.test.ts)
- [src/communications/whatsapp-link.live.test.ts](../../../../packages/services/src/communications/whatsapp-link.live.test.ts)
- [src/communications/whatsapp-delivery.live.test.ts](../../../../packages/services/src/communications/whatsapp-delivery.live.test.ts)

</details>

<details>
<summary>Lote 2 · 15 archivos SQL</summary>

- [src/budget/budget-audit.live.test.ts](../../../../packages/services/src/budget/budget-audit.live.test.ts)
- [src/contact/contact.audit.live.test.ts](../../../../packages/services/src/contact/contact.audit.live.test.ts)
- [src/materials/planning-boards-audit.live.test.ts](../../../../packages/services/src/materials/planning-boards-audit.live.test.ts)
- [src/inventory/inventory-audit.live.test.ts](../../../../packages/services/src/inventory/inventory-audit.live.test.ts)
- [src/inventory/product-unit-audit.live.test.ts](../../../../packages/services/src/inventory/product-unit-audit.live.test.ts)
- [src/inventory-reports/inventory-reports-audit.live.test.ts](../../../../packages/services/src/inventory-reports/inventory-reports-audit.live.test.ts)
- [src/treasury/treasury-platform-audit.live.test.ts](../../../../packages/services/src/treasury/treasury-platform-audit.live.test.ts)
- [src/reports/operational-reports-audit.live.test.ts](../../../../packages/services/src/reports/operational-reports-audit.live.test.ts)
- [src/ar/ar-audit.live.test.ts](../../../../packages/services/src/ar/ar-audit.live.test.ts)
- [src/ar/ar-finance-consumers-audit.live.test.ts](../../../../packages/services/src/ar/ar-finance-consumers-audit.live.test.ts)
- [src/security/access.audit.live.test.ts](../../../../packages/services/src/security/access.audit.live.test.ts)
- [src/project/project-audit.live.test.ts](../../../../packages/services/src/project/project-audit.live.test.ts)
- [src/project/project-write-lock.live.test.ts](../../../../packages/services/src/project/project-write-lock.live.test.ts)
- [src/contact/contact-project-concurrency.live.test.ts](../../../../packages/services/src/contact/contact-project-concurrency.live.test.ts)
- [src/cost-control/cost-control-audit.live.test.ts](../../../../packages/services/src/cost-control/cost-control-audit.live.test.ts)

</details>

<details>
<summary>Lote 3 · 3 archivos SQL</summary>

- [src/ai/live-isolation.test.ts](../../../../packages/services/src/ai/live-isolation.test.ts)
- [src/ai/d111-scoped-live.test.ts](../../../../packages/services/src/ai/d111-scoped-live.test.ts)
- [src/project/project-membership.phase-c.live.test.ts](../../../../packages/services/src/project/project-membership.phase-c.live.test.ts)

</details>

Quedaron fuera las tres suites antiguas de OC, ofertas y facturas que requieren específicamente una base remota a través de [su preparación](../../../../packages/services/src/procurement/fixtures/procurement-regression.ts). Las variantes equivalentes cubiertas en las pruebas locales se detallan en el informe. No se cambió el control de destino. Tampoco se ejecutaron recuperación de copias externas, OCR externo ni envío real de mensajes.

## Regresión de Materiales

En [schedule-interactions.test.ts](../../../../apps/web/features/schedule/lib/schedule-interactions.test.ts#L342) falló `materials field follows URL filter changes and closes a removed deep link`. Se repitió solo y arrojó `resolveMaterialsFieldFilter is not a function`. En HEAD se usaba `parseMaterialsFieldFilter`. El [componente actual](../../../../apps/web/features/materials/materials-field-experience.tsx#L30) usa [resolveMaterialsFieldFilter](../../../../packages/services/src/materials/materials-field.ts#L102). El doble de la prueba todavía ofrece la función anterior.

Para distinguir un fallo del componente de un fallo del doble, en una corrida de control se suministró la función actual y una fila con `shortfallQty: "1.0000"`. Pasó el cambio de filtro y el cierre del enlace profundo. En una fila de cantidad desconocida corresponde esperar la vista completa, según el selector. Se restauró la prueba original. Esta comprobación queda fuera del total.

## Comprobaciones adicionales

Son **20 escenarios T20 a T39** con **26 variantes**. Se presentan por separado de la regresión. Se cuenta una sola vez la emisión de T20 con cambio de empresa aunque se volvió a comprobar indicando también la versión vigente. La segunda corrida de T21 observó la espera mediante `pg_locks`. La primera consulta de actividad no detectó una de las esperas y se excluyó ese tiempo de espera del diagnóstico. El estado final y la cantidad persistida se volvieron a medir.

Los ejemplos siguientes reproducen las aserciones que mostraron las diferencias. Son pruebas de comportamiento para incorporar al trabajar cada corrección. T27 compara lo que vio el usuario con el importe final y T32 evalúa minimización. Sus expectativas se presentan como criterios de revisión del producto, no como nuevas reglas adoptadas. T34 contrasta dos alcances que la interfaz conecta. T38 y T39 usan las dependencias simuladas del componente.

Para repetir, colocar cada bloque SQL en el `describe` raíz del archivo enlazado, conservando el control de base, la preparación y la limpieza. Ejecutar desde `packages/services` con `node --import tsx --test --test-reporter=spec --test-concurrency=1`, el archivo y `--test-name-pattern` del bloque. Ejecutar los grupos con datos propios en procesos separados, especialmente T25, T31 a T33, T34 y T37. T38 y T39 van al final del archivo web indicado y se ejecutan desde `apps/web` con el cargador de servicios. Los fragmentos se ensayaron con tsx. El control de tipos se realizó en los archivos originales restaurados.

<details>
<summary>T20 · Permiso y empresa al emitir</summary>

[ap-platform-audit.live.test.ts](../../../../packages/services/src/ap/ap-platform-audit.live.test.ts)

```ts
  for (const change of ["role", "company"]) {
    it("T20 final audit: invoice issue after changing " + change, async () => {
      const draft = await createSupplierInvoice(manualInvoice("1500"), ctx);
      const where = { userId_tenantId: { tenantId, userId: actorId } };
      let outcome: Promise<PromiseSettledResult<unknown>[]> | undefined;
      try {
      await prisma.$transaction(async tx => {
        const [blocker] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid FROM projects
          WHERE "tenantId" = ${tenantId} AND id = ${projectId} FOR NO KEY UPDATE`;
        assert.ok(blocker);
        outcome = Promise.allSettled([issueSupplierInvoice(draft.id, ctx, projectId)]);
        const deadline = Date.now() + 8_000;
        while (true) {
          const [state] = await tx.$queryRaw<{ waiting: boolean }[]>`
            SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE ${blocker.pid} = ANY(pg_blocking_pids(pid))) AS waiting`;
          if (state?.waiting) break;
          assert.ok(Date.now() < deadline, "operation did not reach the project lock");
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        await tx.userMembership.update({ where, data: change === "role" ? { roles: ["VIEWER"] } : { companyId: secondCompanyId } });
      }, { timeout: 15_000 });
      assert.ok(outcome);
      const [result] = await outcome;
        const row = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: draft.id } });
        const debt = await prisma.payable.count({ where: { tenantId, supplierInvoiceId: draft.id } });
        assert.deepEqual([result?.status, row.status, debt], ["rejected", "DRAFT", 0]);
      } finally {
        if (outcome) await outcome;
        await prisma.userMembership.update({ where, data: { roles: ctx.roles, companyId } });
      }
    });
  }
```

</details>

<details>
<summary>T20c · Versión vigente, edición y anulación</summary>

[ap-platform-audit.live.test.ts](../../../../packages/services/src/ap/ap-platform-audit.live.test.ts)

```ts
  for (const operation of ["issue", "edit", "cancel"]) {
    it("T20c final audit: operator reassigned before " + operation, async () => {
      const draft = await createSupplierInvoice(manualInvoice("1500"), ctx);
      const where = { userId_tenantId: { tenantId, userId: actorId } };
      if (operation === "cancel") await issueSupplierInvoice(draft.id, ctx, projectId);
      const before = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: draft.id } });
      const write = async () => {
        if (operation === "edit") return updateSupplierInvoice(draft.id, { notes: "Changed after reassignment" }, ctx, projectId);
        if (operation === "issue") return issueSupplierInvoice(draft.id, ctx, projectId, before.updatedAt.toISOString());
        return cancelSupplierInvoice(draft.id, ctx, projectId, "Synthetic reversal");
      };
      let outcome: Promise<PromiseSettledResult<unknown>[]> | undefined;
      try {
      await prisma.$transaction(async tx => {
        const [blocker] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid FROM projects
          WHERE "tenantId" = ${tenantId} AND id = ${projectId} FOR NO KEY UPDATE`;
        assert.ok(blocker);
        outcome = Promise.allSettled([write()]);
        const deadline = Date.now() + 8_000;
        while (true) {
          const [state] = await tx.$queryRaw<{ waiting: boolean }[]>`
            SELECT EXISTS (SELECT 1 FROM pg_locks WHERE NOT granted AND ${blocker.pid} = ANY(pg_blocking_pids(pid))) AS waiting`;
          if (state?.waiting) break;
          assert.ok(Date.now() < deadline, "operation did not reach the project lock");
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        await tx.userMembership.update({ where, data: { companyId: secondCompanyId } });
      }, { timeout: 15_000 });
      assert.ok(outcome);
      const [result] = await outcome;
        const row = await prisma.supplierInvoice.findUniqueOrThrow({ where: { id: draft.id } });
        const debt = await prisma.payable.count({ where: { tenantId, supplierInvoiceId: draft.id, status: { not: "CANCELLED" } } });
        assert.deepEqual([result?.status, row.status, row.notes, debt], ["rejected", before.status, before.notes, operation === "cancel" ? 1 : 0]);
      } finally {
        if (outcome) await outcome;
        await prisma.userMembership.update({ where, data: { companyId } });
      }
    });
  }
```

</details>

<details>
<summary>T21 · Reversión física</summary>

[procurement-orders-audit.live.test.ts](../../../../packages/services/src/procurement/procurement-orders-audit.live.test.ts)

```ts
  for (const change of ["role", "company"]) {
    it("T21 final audit: reversal after changing " + change, async () => {
      const s = await scope(), po = await order(s, { product: true }), pending = await draft(po, ["2"], warehouseId);
      const receipt = await confirmPurchaseReceipt(pending.id, ctx, pending.updatedAt.toISOString());
      const fresh = await prisma.purchaseReceipt.findUniqueOrThrow({ where: { id: receipt.id } });
      const where = { userId_tenantId: { userId: actorId, tenantId } };
      let outcome: Promise<PromiseSettledResult<unknown>[]> | undefined;
      try {
      await prisma.$transaction(async tx => {
        const [blocker] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid FROM projects
          WHERE "tenantId" = ${tenantId} AND id = ${s.projectId} FOR NO KEY UPDATE`;
        assert.ok(blocker);
        outcome = Promise.allSettled([cancelPurchaseReceipt(receipt.id, ctx, fresh.updatedAt.toISOString())]);
        const deadline = Date.now() + 8_000;
        while (true) {
          const [state] = await tx.$queryRaw<{ waiting: boolean }[]>`
            SELECT EXISTS (SELECT 1 FROM pg_locks WHERE NOT granted AND ${blocker.pid} = ANY(pg_blocking_pids(pid))) AS waiting`;
          if (state?.waiting) break;
          assert.ok(Date.now() < deadline, "operation did not reach the project lock");
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        await tx.userMembership.update({ where, data: change === "role" ? { roles: ["VIEWER"] } : { companyId: otherCompanyId } });
      }, { timeout: 15_000 });
      assert.ok(outcome);
      const [result] = await outcome;
        const row = await prisma.purchaseReceipt.findUniqueOrThrow({ where: { id: receipt.id } });
        const line = await prisma.purchaseOrderLine.findUniqueOrThrow({ where: { id: po.lines[0]!.id } });
        const stock = await prisma.stockMovement.count({ where: { purchaseReceiptId: receipt.id, status: "CONFIRMED" } });
        assert.deepEqual([result?.status, row.status, line.receivedQuantity.toString(), stock], ["rejected", "CONFIRMED", "2", 1]);
      } finally {
        if (outcome) await outcome;
        await prisma.userMembership.update({ where, data: { roles: ctx.roles, companyId } });
      }
    });
  }
```

</details>

<details>
<summary>T22 y T23 · Inventario y reservas</summary>

[procurement-orders-audit.live.test.ts](../../../../packages/services/src/procurement/procurement-orders-audit.live.test.ts)

```ts
  it("T22 final audit: inventory disabled after drafting receipt", async () => {
    const po = await order(await scope(), { product: true }), pending = await draft(po, ["2"], warehouseId);
    try {
      await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "INVENTORY", isEnabled: false } });
      const [result] = await Promise.allSettled([confirmPurchaseReceipt(pending.id, ctx, pending.updatedAt.toISOString())]);
      const stock = await prisma.stockMovement.count({ where: { purchaseReceiptId: pending.id, status: "CONFIRMED" } });
      assert.deepEqual([result.status, stock], ["rejected", 0]);
    } finally {
      await prisma.tenantModuleSetting.deleteMany({ where: { tenantId, moduleKey: "INVENTORY" } });
    }
  });

  it("T23 final audit: inconsistent parent of a receipt cannot change availability in another project", async () => {
    const a = await scope(), b = await scope(), po = await order(a), pending = await draft(po, ["3"]);
    const lines = (await getPurchaseOrderById(po.id, ctx)).lines;
    await prisma.purchaseReceipt.update({ where: { id: pending.id }, data: { projectId: b.projectId } });
    const result = await getPoLinesForReceiptForm(po.id, lines, ctx).catch((e: unknown) => {
      if (isConflict(e)) return null;
      throw e;
    });
    if (result) assert.equal(result[0]?.remainingQuantity, "10.0000");
  });
```

</details>

<details>
<summary>T24 · Oferta corregida</summary>

[purchase-requests-audit.live.test.ts](../../../../packages/services/src/procurement/purchase-requests-audit.live.test.ts)

```ts
  it("T24 final audit: changed offer cannot award an additional line without reviewing it", async () => {
    const s = await scope();
    const pr = await request(s, { submitted: true, lines: [lineInput(s), lineInput(s, { description: "Synthetic labor request", costAnalysisLineId: s.laborApuId, lineType: "SERVICE", unit: "h", quantity: "1.5", sortOrder: 1 })] });
    const q = await createProcurementQuote({ purchaseRequestId: pr.id, supplierContactId: contactId, currency: "ARS",
      iibbPerceptionRate: "0", validUntil: "2050-01-01", lines: quoteLines(pr).map((l, i) => i === 0 ? l : { ...l, unitPrice: "0", offerKind: "NOT_QUOTED" as const }) }, ctx);
    const observed = await prisma.procurementQuoteLine.count({ where: { procurementQuoteId: q.id, offerKind: "QUOTED" } });
    assert.equal(observed, 1);
    await updateProcurementQuote(q.id, pr.id, { lines: quoteLines(pr) }, ctx);
    const result = await selectProcurementQuoteAndCreatePo(q.id, ctx);
    const po = await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: result.purchaseOrderId }, include: { lines: true } });
    assert.deepEqual([po.status, po.lines.length], ["DRAFT", observed]);
  });
```

</details>

<details>
<summary>T25 · 101 documentos</summary>

[ap-platform-audit.live.test.ts](../../../../packages/services/src/ap/ap-platform-audit.live.test.ts)

```ts
  it("T25 final audit: CSV of 101 company payables and supplier invoices", async () => {
    const { exportCompanyPayablesCsv, exportCompanySupplierInvoicesCsv } = await import("../report-exports/report-export.service");
    const { listCompanyPayables } = await import("./payable.service");
    for (let i = 0; i < 101; i++) await issued();
    const { total } = await listCompanyPayables(ctx, {});
    const n = (csv: string) => csv.trimEnd().split(/\r?\n/).length - 1;
    const [ap, invoices] = await Promise.all([exportCompanyPayablesCsv({}, ctx), exportCompanySupplierInvoicesCsv({}, ctx)]);
    assert.deepEqual({ debt: n(ap.content), invoices: n(invoices.content) }, { debt: total, invoices: total });
  });
```

</details>

<details>
<summary>T26 · Egreso y devolución</summary>

[procurement-orders-audit.live.test.ts](../../../../packages/services/src/procurement/procurement-orders-audit.live.test.ts)

```ts
  for (const kind of ["advance", "refund"]) {
    it("T26 final audit: same UUID for " + kind + " movements", async () => {
      const s = await scope(), po = await order(s);
      const account = await createTreasuryAccount(createTreasuryAccountSchema.parse({
        name: "Synthetic audit-" + kind, type: "CASH", currency: "ARS", openingBalance: "500",
      }), ctx);
      const args = { projectId: s.projectId, supplierContactId: contactId, purchaseOrderId: po.id,
        accountId: account.id, currency: "ARS", amount: "30", paymentDate: date, idempotencyKey: randomUUID() };
      const advance = await registerSupplierAdvance(args, ctx);
      const refundArgs = { refundDate: date, amount: "10", reference: "Comprobante demo", idempotencyKey: randomUUID() };
      const key = kind === "advance" ? args.idempotencyKey : refundArgs.idempotencyKey;
      const run = (idempotencyKey: string) => kind === "advance"
        ? registerSupplierAdvance({ ...args, idempotencyKey }, ctx)
        : refundSupplierAdvance(s.projectId, advance.id, { ...refundArgs, idempotencyKey }, ctx);
      const first = await run(key), retry = await run(key);
      assert.equal(first.movementId, retry.movementId);
      const last = await run(key.toUpperCase());
      const moves = await prisma.accountMovement.findMany({ where: { tenantId, accountId: account.id,
        sourceType: "SUPPLIER_ADVANCE", type: kind === "advance" ? "OUTFLOW" : "INFLOW" } });
      assert.deepEqual([last.movementId === first.movementId, moves.length], [true, 1]);
    });
  }
```

</details>

<details>
<summary>T27 · Cambio del saldo revisado</summary>

[ap-platform-audit.live.test.ts](../../../../packages/services/src/ap/ap-platform-audit.live.test.ts)

```ts
  it("T27 final audit: reviewed full payment after a previous partial is reversed", async () => {
    const { payable } = await issued("ARS", true);
    const partial = await createPayment({ payableId: payable.id, accountId: arsAccountId, paymentDate: day,
      amount: "40", idempotencyKey: randomUUID(), reference: null }, ctx, projectId);
    const seen = await prisma.payable.findUniqueOrThrow({ where: { id: payable.id } });
    const reviewedBalance = seen.originalAmount.minus(seen.paidAmount).toFixed(2);
    assert.equal(reviewedBalance, "60.00");
    await cancelPayment(partial.id, ctx, projectId, "Anulación de prueba");
    const result = await createPayment({ payableId: payable.id, accountId: arsAccountId, paymentDate: day,
      payFullBalance: true, idempotencyKey: randomUUID(), reference: null }, ctx, projectId);
    const actual = await prisma.payment.findUniqueOrThrow({ where: { id: result.id } });
    assert.equal(actual.amount.toFixed(2), reviewedBalance);
  });
```

</details>

<details>
<summary>T28 · Solicitud revisada en el chat</summary>

[procurement-platform-audit.live.test.ts](../../../../packages/services/src/procurement/procurement-platform-audit.live.test.ts)

```ts
  it("T28 final audit: procurement chat when budgets are switched off after review", async () => {
    const original = Object.fromEntries(["AUTH_SECRET", "BLOQER_AI_ENABLED", "BLOQER_AI_PROCUREMENT_CHAT_ENABLED"].map(k => [k, process.env[k]]));
    Object.assign(process.env, { AUTH_SECRET: randomUUID(), BLOQER_AI_ENABLED: "true", BLOQER_AI_PROCUREMENT_CHAT_ENABLED: "true" });
    const s = await scope();
    const data = { kind: "request", projectId: s.projectId, companyId, date: "2026-12-22", notes: "Synthetic request",
      lines: [{ description: "Synthetic material", lineType: "MATERIAL", unit: "bolsas", wbsNodeId: s.wbsNodeId, quantity: "1,25" }] };
    try {
      const review = await reviewProcurementDraft(data, ctx);
      await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey: "BUDGETS", isEnabled: false } });
      const [nextReview, confirmed] = await Promise.allSettled([reviewProcurementDraft(data, ctx),
        confirmProcurementDraft({ token: review.token, confirmed: true }, ctx)]);
      const total = await prisma.purchaseRequest.count({ where: { tenantId, projectId: s.projectId } });
      assert.deepEqual([nextReview.status, confirmed.status, total], ["rejected", "rejected", 0]);
    } finally {
      await prisma.tenantModuleSetting.deleteMany({ where: { tenantId, moduleKey: "BUDGETS" } });
      for (const [k, v] of Object.entries(original)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
  });
```

</details>

<details>
<summary>T29 · Producto que deja de estar activo</summary>

[purchase-requests-audit.live.test.ts](../../../../packages/services/src/procurement/purchase-requests-audit.live.test.ts)

```ts
  it("T29 final audit: inactive product following a valid request and quote", async () => {
    const s = await scope();
    const product = await prisma.product.create({ data: { tenantId, companyId, unit: "kg", sku: randomUUID(), name: "Synthetic item" } });
    const pr = await request(s, { submitted: true, lines: [lineInput(s, { productId: product.id })] });
    const q = await quote(pr);
    await prisma.product.update({ where: { id: product.id }, data: { status: "INACTIVE" } });
    const result = await selectProcurementQuoteAndCreatePo(q.id, ctx);
    const line = await prisma.purchaseOrderLine.findFirstOrThrow({ where: { purchaseOrderId: result.purchaseOrderId } });
    assert.equal(line.productId === product.id, false);
  });
```

</details>

<details>
<summary>T30 · Dos formas de escribir el mismo UUID</summary>

[document-intake.live.test.ts](../../../../packages/services/src/ap/document-intake.live.test.ts)

```ts
  it("T30 final audit: same intake UUID in upper and lower case", async () => {
    const idempotencyKey = randomUUID(), batchKey = randomUUID(), data = review();
    const first = await prepareDocumentIntake({ idempotencyKey, batchKey }, owner);
    const repeated = await prepareDocumentIntake({ idempotencyKey, batchKey }, owner);
    assert.equal(repeated.id, first.id);
    const second = await prepareDocumentIntake({ idempotencyKey: idempotencyKey.toUpperCase(), batchKey }, owner);
    const documents = new Set([first.id, second.id]);
    const invoices = new Set<string>();
    for (const id of documents) {
      const saved = await saveDocumentIntakeReview({ id, expectedVersion: 0, review: data }, owner);
      const result = await finalizeDocumentIntake({ id, expectedVersion: saved.reviewVersion }, owner);
      invoices.add(result.invoiceId);
    }
    assert.deepEqual([documents.size, invoices.size], [1, 1]);
  });
```

</details>

<details>
<summary>T31 a T33 · Avisos y lectura sin autorización vigente</summary>

[ap-platform-audit.live.test.ts](../../../../packages/services/src/ap/ap-platform-audit.live.test.ts)

```ts
  it("T31 final audit: scoped notifications of a shared project", async () => {
    const { listMyNotifications } = await import("../notifications/notification.service");
    const shared = await prisma.project.create({ data: { tenantId, companyId: null, clientContactId: supplierId,
      code: "AP-READ", name: "Synthetic AP shared reads", status: "ACTIVE" } });
    const budget = await prisma.budget.create({ data: { tenantId, companyId: null, projectId: shared.id,
      name: "Synthetic shared budget", versionNumber: 1, status: "APPROVED" } });
    const item = await prisma.wbsNode.create({ data: { budgetId: budget.id, type: "ITEM", code: "1", name: "Synthetic line" } });
    const other = { ...ctx, actorUserId: otherActorId, companyId: secondCompanyId };
    const draft = (session: ServiceContext, project: string | null, unitPrice: string, purchaseOrderId?: string) =>
      createSupplierInvoice(createSupplierInvoiceSchema.parse({
        projectId: project, supplierContactId: supplierId, issueDate: day, dueDate: day, currency: "ARS", purchaseOrderId,
        invoiceLetter: "A", iibbPerceptionRate: "0", lines: [{ description: "Synthetic material", quantity: "1", unitPrice,
          taxRate: "0", wbsNodeId: project === shared.id ? item.id : project ? wbsId : null }],
      }), session);
    const a = await draft(ctx, shared.id, "100");
    const issueAndPay = async (id: string, session: ServiceContext) => {
      await issueSupplierInvoice(id, session, shared.id);
      const payable = await prisma.payable.findUniqueOrThrow({ where: { supplierInvoiceId: id } });
      return createPayment({ payableId: payable.id, accountId: arsAccountId, paymentDate: day,
        amount: "40", idempotencyKey: randomUUID(), reference: null }, session, shared.id);
    };
    const paymentA = await issueAndPay(a.id, ctx);
    assert.ok(paymentA.id);
    const notices = await prisma.notification.findMany({ where: { tenantId, companyId, linkedEntityId: a.id, recipientUserId: otherActorId } });
    const list = await listMyNotifications("all", other);
    const sent = await prisma.emailDeliveryLog.count({ where: { tenantId } });
    assert.deepEqual({ persisted: notices.map(n => n.type).sort(), visible: list.items.length, sent }, { persisted: [], visible: 0, sent: 0 });
  });

  it("T32 final audit: restricted procurement recipient in corporate AP", async () => {
    const { listMyNotifications } = await import("../notifications/notification.service");
    const target: ServiceContext = { ...ctx, actorUserId: otherActorId, roles: ["PROCUREMENT"] };
    const where = { userId_tenantId: { userId: otherActorId, tenantId } };
    try {
      await prisma.userMembership.update({ where, data: { companyId, roles: target.roles } });
      const { payable, invoiceId } = await issued();
      const payment = await createPayment({ payableId: payable.id, accountId: arsAccountId, paymentDate: day,
        amount: "40", idempotencyKey: randomUUID(), reference: null }, ctx, null);
      assert.ok(payment.id);
      await assert.rejects(getCompanyPayableById(payable.id, target), denied);
      const list = await listMyNotifications("all", target);
      const notice = list.items.find(n => n.linkedEntityId === invoiceId && n.type === "PAYMENT_CONFIRMED");
      assert.deepEqual([notice?.body?.includes("40.00 ARS") ?? false, notice?.body?.includes("Synthetic AP ARS") ?? false], [false, false]);
    } finally {
      await prisma.userMembership.update({ where, data: { companyId: secondCompanyId, roles: ["OWNER"] } });
    }
  });

  it("T33 final audit: AP read after revoking account during a synthetic provider request", async () => {
    const { createFakeAiProvider } = await import("@bloqer/ai");
    const { matchAuthorizedIssuer, previewSupplierInvoiceDocument } = await import("./supplier-invoice-document-preview.service");
    const { assertApTenantModule } = await import("../tenant-modules/tenant-module-enforcement");
    const { assertProjectAllowsOperationalMutation } = await import("../project/project-operational-guard");
    const { resolveCompanyIdForAp } = await import("./supplier-invoice.service");
    const where = { userId_tenantId: { userId: actorId, tenantId } };
    const document = {
  documentKind: "INVOICE", supplierName: "Synthetic AP counterparty", supplierTaxId: null,
  fiscalReference: "FIXTURE-001", invoiceLetter: "A", issueDate: "2026-11-19", dueDate: null,
  currency: "ARS", pricesIncludeTax: false, iibbPerceptionRate: "0", iibbPerceptionAmount: "0.00",
  subtotal: "100.00", taxTotal: "21.00", total: "121.00", hasUnsupportedTaxes: false,
  lines: [{ description: "Material sintético", quantity: "1", unitPrice: "100", taxRate: "21", discountPercent: "0" }],
};
    const provider = createFakeAiProvider({ turns: [{ kind: "text", text: JSON.stringify(document) }] });
    provider.capabilities.supportsVision = true;
    provider.capabilities.supportsStructuredOutput = true;
    const generate = provider.generateResponse;
    provider.generateResponse = async (request) => {
      await prisma.userMembership.update({ where, data: { status: "INACTIVE" } });
      return generate(request);
    };
    try {
      const result = await previewSupplierInvoiceDocument({ projectId, mimeType: "application/pdf", bytes: Buffer.from("%PDF-1.4\nSYNTHETIC FIXTURE ONLY\n%%EOF") }, ctx, {
        admit: async () => {}, enabled: () => true, matchIssuer: matchAuthorizedIssuer, assertModule: assertApTenantModule,
        assertProject: assertProjectAllowsOperationalMutation, resolveCompany: resolveCompanyIdForAp, provider: () => provider,
        config: () => ({ enabled: true, providerId: "fake", model: "fake", timeoutMs: 10_000, maxToolCalls: 1, maxAgentTurns: 1, maxOutputTokens: 1_000 }),
      });
      assert.equal((await prisma.userMembership.findUniqueOrThrow({ where })).status, "INACTIVE");
      assert.equal(result.supplierMatch?.candidates.some(c => c.id === supplierId), false);
    } finally {
      await prisma.userMembership.update({ where, data: { status: "ACTIVE" } });
    }
  });
```

</details>

<details>
<summary>T34 · Asistente y vista de destino</summary>

[ap-platform-audit.live.test.ts](../../../../packages/services/src/ap/ap-platform-audit.live.test.ts)

```ts
  it("T34 final audit: payable summary and its linked list", async () => {
    const { getPayableAgingReport } = await import("../aging/aging.service");
    const { buildAiExecutionContext } = await import("../ai/context");
    const { createDefaultBloqerAiToolRegistry } = await import("../ai/create-default-registry");
    await issued("ARS", true); await issued("ARS", false);
    const service = buildAiExecutionContext({ service: ctx });
    const result = await createDefaultBloqerAiToolRegistry().execute(service, { id: randomUUID(), name: "get_payables", argumentsJson: "{}" });
    assert.ok(!result.isError);
    const list = await getPayableAgingReport({ corporateOnly: true }, ctx);
    const all = await getPayableAgingReport({}, ctx);
    assert.ok(result.content.includes(all.byCurrency.ARS!.totalBalance));
    assert.equal(all.byCurrency.ARS!.totalBalance, list.byCurrency.ARS!.totalBalance);
  });
```

</details>

<details>
<summary>T35 · Revisión y creación con módulo deshabilitado</summary>

[document-intake.live.test.ts](../../../../packages/services/src/ap/document-intake.live.test.ts)

```ts
  for (const moduleKey of ["PROJECTS", "BUDGETS"] as const) {
    it("T35 final audit: ordinary intake after loss of " + moduleKey, async () => {
    const project = await prisma.project.create({ data: { tenantId, companyId, name: "Review sources", code: "GATE-" + moduleKey,
      status: "ACTIVE", country: "AR", clientContactId: supplierId } });
    const projectId = project.id;
    const budget = await prisma.budget.create({ data: { tenantId, companyId, projectId, versionNumber: 1,
      name: "Review sources", status: "APPROVED", wbsNodes: { create: { type: "ITEM", code: "1", name: "Synthetic item" } } },
      include: { wbsNodes: true } });
    await prisma.projectMembership.create({ data: { tenantId, projectId, userId: owner.actorUserId } });
    const key = randomUUID();
    const { id } = await prepareDocumentIntake({ projectId, idempotencyKey: key }, owner);
    const values = review();
    values.invoice.lines[0]!.wbsNodeId = budget.wbsNodes[0]!.id;
    const save = { id, expectedVersion: 0, review: values };
      const gate = await prisma.tenantModuleSetting.create({ data: { tenantId, moduleKey, isEnabled: false } });
      try {
        const [saved] = await Promise.allSettled([saveDocumentIntakeReview(save, owner)]);
        const [created] = saved.status === "fulfilled" ? await Promise.allSettled([finalizeDocumentIntake({ id, expectedVersion: saved.value.reviewVersion }, owner)]) : [];
        const count = await prisma.supplierInvoice.count({ where: { tenantId, projectId } });
        assert.deepEqual([saved.status, created?.status, count], ["rejected", undefined, 0]);
      } finally { await prisma.tenantModuleSetting.delete({ where: { id: gate.id } }); }
    });
  }
```

</details>

<details>
<summary>T36 · Borrado interrumpido en recepción de WhatsApp</summary>

[whatsapp-link.live.test.ts](../../../../packages/services/src/communications/whatsapp-link.live.test.ts)

```ts
  it("T36 final audit: retry after authorization changed during storage and interrupted deletion", async () => {
    const actor = await employee(["OWNER"]), r = await pending(actor);
    await r.decide();
    const msg = mediaMessage(r.msg);
    await withSyntheticStorageObjects(async objects => simulateMedia(pdf, async () => {
      const set = objects.set.bind(objects), remove = objects.delete.bind(objects);
      const flag = process.env.BLOQER_WHATSAPP_INVOICES_ENABLED;
      try {
        objects.set = (key, bytes) => { const result = set(key, bytes); process.env.BLOQER_WHATSAPP_INVOICES_ENABLED = "false"; return result; };
        objects.delete = () => { throw new Error("Synthetic failure of the first storage deletion"); };
        await Promise.allSettled([sendMedia(msg)]);
      } finally {
        objects.set = set; objects.delete = remove; process.env.BLOQER_WHATSAPP_INVOICES_ENABLED = flag;
      }
      const row = await findReceipt(msg);
      assert.ok(row.discardedAt);
      assert.equal(row.storedAt, null);
      await sendMedia(msg);
      const [cleanup] = await Promise.allSettled([cleanupWhatsAppInvoiceStaging(row.id, actor)]);
      assert.deepEqual(await listWhatsAppInvoices(actor), []);
      assert.equal(row.intakeId, null);
      assert.equal(objects.size, 0, "staged files: " + objects.size + ", cleanup: " + cleanup.status);
    }));
  });
```

</details>

<details>
<summary>T37 · 500 saldadas y una impaga</summary>

[ap-platform-audit.live.test.ts](../../../../packages/services/src/ap/ap-platform-audit.live.test.ts)

```ts
  it("T37 final audit: mobile board with 500 settled obligations and one more recent open obligation", async () => {
    const { listPayablesFieldBoard } = await import("./payable.service");
    const { filterAndSortPayablesFieldRows } = await import("./payables-field");
    for (let i = 0; i < 500; i++) {
      const { payable } = await issued();
      await createPayment({ payableId: payable.id, accountId: arsAccountId, paymentDate: day,
        payFullBalance: true, idempotencyKey: randomUUID(), reference: null }, ctx, null);
    }
    const draft = await createSupplierInvoice(createSupplierInvoiceSchema.parse({ projectId: null,
      supplierContactId: supplierId, issueDate: day, dueDate: "2026-12-10", currency: "ARS", invoiceLetter: "A",
      iibbPerceptionRate: "0", lines: [{ description: "Open supplier invoice", quantity: "1", unitPrice: "100", taxRate: "0", wbsNodeId: null }] }), ctx);
    await issueSupplierInvoice(draft.id, ctx);
    const board = await listPayablesFieldBoard(ctx, { companyOnly: true });
    const visible = filterAndSortPayablesFieldRows(board.rows, "pending", "2026-12-17", "");
    const pending = await prisma.payable.count({ where: { tenantId, companyId, projectId: null, status: "OPEN" } });
    assert.equal(pending, 1);
    assert.deepEqual([board.total, board.truncatedFetch, board.rows.length, visible.length], [501, true, 500, 1]);
  });
```

</details>

<details>
<summary>T38 y T39 · Reintentar el lote y volver a abrir el formulario</summary>

[supplier-invoice-document-ui.test.ts](../../../../apps/web/features/ap/lib/supplier-invoice-document-ui.test.ts)

```ts
test("T38 final audit: a partial upload must not change company on refresh", async () => {
  const env = environment();
  const original = new File(["%PDF-1.4\nSynthetic A\n%%EOF"], "A.pdf", { type: "application/pdf" });
  const prepared: string[] = [], uploaded: string[] = [];
  let refreshes = 0;
  env.globals.fetch = async () => ({ ok: false });
  env.dependencies["next/navigation"] = { useRouter: () => ({ refresh: () => { refreshes++; } }) };
  env.dependencies["next/link"] = { default: "Link" };
  env.dependencies["@bloqer/validators"] = { DOCUMENT_INTAKE_MAX_FILES: 20, DOCUMENT_INTAKE_MAX_BYTES: 3 * 1024 * 1024 };
  env.dependencies["../lib/document-intake-preview"] = {};
  env.dependencies["../lib/document-intake-client"] = {
    intakeSourceFromFile: async (file: File) => ({ originalFileName: file.name }),
    unwrapIntakeResult: (value: { error?: string; data?: unknown }) => { if (value.error) throw new Error(value.error); return value.data; },
    uploadIntakeFile: async (id: string, file: File) => { assert.equal(file, original); uploaded.push(id); },
  };
  env.dependencies["@/app/(app)/ingreso-documental/actions"] = {
    prepareIntakeAction: async (_: unknown, company: string) => {
      prepared.push(company);
      return company === "A" ? { error: "La empresa activa cambió" } : { data: { id: "receipt-B" } };
    },
    recoverIntakeAction: async () => ({ data: null }),
  };
  const { DocumentIntakeInbox } = env.load<{ DocumentIntakeInbox: (p: unknown) => Element }>("../components/document-intake-inbox.tsx");
  const render = (companyId: string) => env.render(() => DocumentIntakeInbox({ items: [], companyId,
    projectId: null, canCreate: true, storageConfigured: true }));
  elements(render("A"), "Input")[0]!.props.onChange({ target: { files: [original] } });
  await env.settle();
  assert.equal(refreshes, 1);
  const after = render("B");
  const retry = elements(after, "Button").find(el => content(el).includes("Reintentar esta carga"));
  retry?.props.onClick();
  await env.settle();
  assert.deepEqual({ prepared, uploaded }, { prepared: ["A"], uploaded: [] });
});

test("T39 final audit: advance UUID across re-render and remount before acknowledgement", () => {
  const mount = () => {
    const env = environment();
    const { useIdempotencyKey } = env.load<{ useIdempotencyKey: () => { idempotencyKey: string } }>("../../../lib/use-idempotency-key.ts");
    const get = () => env.render(useIdempotencyKey).idempotencyKey;
    const first = get();
    assert.equal(get(), first);
    return first;
  };
  assert.equal(mount() === mount(), true);
});
```

</details>
