import type { CertificationMode, Prisma } from "@bloqer/database";
import { can } from "@bloqer/domain";
import { companyScopeFilter } from "../company-scope";
import { ServiceError, type ServiceContext } from "../types";

export function canAdministerCertifications(roles: ServiceContext["roles"]) {
  return (
    roles.some((role) => role === "OWNER" || role === "ADMIN") &&
    can(roles, "EDIT", "CERTIFICATIONS")
  );
}

// The project is the boundary, even on a shared project with several budgets.
// No amounts, identities or document details from other companies leave this read.
export async function readCertificationMode(
  db: Pick<Prisma.TransactionClient, "project">,
  projectId: string,
  ctx: ServiceContext,
) {
  const project = await db.project.findFirst({
    where: { id: projectId, tenantId: ctx.tenantId, ...companyScopeFilter(ctx) },
    select: {
      certificationMode: true,
      contractSheets: { where: { tenantId: ctx.tenantId }, select: { id: true }, take: 1 },
      certifications: {
        where: {
          tenantId: ctx.tenantId,
          OR: [{ status: { not: "CANCELLED" } }, { issueDate: { not: null } }],
        },
        select: { status: true, contractSheetId: true, issueDate: true },
      },
    },
  });
  if (!project) throw new ServiceError("NOT_FOUND", "Obra no encontrada.");

  const sources = new Set<CertificationMode>();
  const drafts = new Set<CertificationMode>();
  if (project.contractSheets.length) sources.add("OFFICIAL");
  for (const cert of project.certifications) {
    const source = cert.contractSheetId ? "OFFICIAL" : "BLOQER";
    // A rejection or a cancellation after issue cannot unlock a project.
    if (cert.status === "DRAFT" && !cert.issueDate) drafts.add(source);
    else sources.add(source);
  }
  const locked = sources.size > 0;
  if (project.certificationMode) sources.add(project.certificationMode);
  const mixed = sources.size > 1;
  const mode = sources.size === 1 ? [...sources][0]! : null;
  return {
    mode,
    mixed,
    locked,
    hasDrafts: drafts.size > 0,
    conflictingDrafts: [...drafts].some((source) => source !== mode),
  };
}

export async function assertProjectCertificationMode(
  db: Pick<Prisma.TransactionClient, "project">,
  projectId: string,
  source: CertificationMode,
  ctx: ServiceContext,
) {
  const state = await readCertificationMode(db, projectId, ctx);
  if (state.mixed)
    throw new ServiceError(
      "CONFLICT",
      "La obra tiene antecedentes de ambas modalidades. Revisalos con Administración.",
    );
  if (!state.mode)
    throw new ServiceError(
      "CONFLICT",
      "Administración debe definir la modalidad de certificación de la obra.",
    );
  if (state.conflictingDrafts)
    throw new ServiceError(
      "CONFLICT",
      "Resolvé los borradores de la otra modalidad antes de continuar.",
    );
  if (state.mode !== source)
    throw new ServiceError(
      "CONFLICT",
      state.mode === "OFFICIAL"
        ? "Esta obra se certifica exclusivamente con el presupuesto oficial."
        : "Esta obra se certifica exclusivamente con la cotización de Bloqer.",
    );
}
