import assert from "node:assert/strict";
import { test } from "node:test";
import { prisma } from "@bloqer/database";
import { listAllContacts } from "../contact/contact.service";
import { clearProjectAccessModeCache } from "../security/access";
import { ServiceError, type ServiceContext } from "../types";
import { listProcurementSuppliers } from "./procurement-supplier-options.service";

test("a project manager may select active suppliers of this tenant without Directory or unrelated project access", async (t) => {
  const ctx: ServiceContext = { tenantId: "tenant", actorUserId: "manager", roles: ["PROJECT_MANAGER"], companyId: "company" };
  const project = { id: "project", tenantId: "tenant", companyId: "company", status: "ACTIVE" };
  const supplier = { id: "supplier", legalName: "Proveedor", fantasyName: null };
  let member = true;
  let procurement = true;
  let projects = true;
  const denied = (err: unknown) => err instanceof ServiceError && err.code === "FORBIDDEN";
  function stub(target: object, key: string, value: unknown) {
    const delegate = target as Record<string, unknown>;
    const original = delegate[key];
    delegate[key] = value;
    t.after(() => { delegate[key] = original; });
  }
  clearProjectAccessModeCache();
  t.after(clearProjectAccessModeCache);
  stub(prisma.tenantModuleSetting, "findMany", async () => [
    { moduleKey: "DIRECTORY", isEnabled: false }, { moduleKey: "PROCUREMENT", isEnabled: procurement },
    { moduleKey: "PROJECTS", isEnabled: projects },
  ]);
  stub(prisma.tenant, "findUnique", async () => ({ projectAccessMode: "MEMBERSHIP_SCOPED" }));
  stub(prisma.project, "findUnique", async () => project);
  stub(prisma.projectMembership, "findUnique", async () => member ? { id: "membership" } : null);
  const contacts = t.mock.fn(async (args: { where: unknown; select: unknown }) => {
    assert.deepEqual(args.where, {
      tenantId: ctx.tenantId, status: "ACTIVE",
      roles: { some: { tenantId: ctx.tenantId, role: "SUPPLIER", status: "ACTIVE" } },
    });
    assert.deepEqual(args.select, { id: true, legalName: true, fantasyName: true });
    return [supplier];
  });
  stub(prisma.contact, "findMany", contacts);
  await assert.rejects(listAllContacts({ role: "SUPPLIER" }, ctx), denied);
  await assert.rejects(listProcurementSuppliers(project.id, { ...ctx, roles: ["VIEWER"] }), denied);
  await assert.rejects(listProcurementSuppliers(project.id, { ...ctx, roles: ["WAREHOUSE"] }), denied);
  await assert.rejects(listProcurementSuppliers(project.id, { ...ctx, tenantId: "other" }), denied);
  await assert.rejects(listProcurementSuppliers(project.id, { ...ctx, companyId: "other" }), denied);
  member = false;
  await assert.rejects(listProcurementSuppliers(project.id, ctx), denied);
  member = true;
  procurement = false;
  await assert.rejects(listProcurementSuppliers(project.id, ctx), denied);
  procurement = true;
  projects = false;
  await assert.rejects(listProcurementSuppliers(project.id, ctx), denied);
  projects = true;
  assert.deepEqual(await listProcurementSuppliers(project.id, ctx), [supplier]);
  assert.equal(contacts.mock.callCount(), 1);
});
