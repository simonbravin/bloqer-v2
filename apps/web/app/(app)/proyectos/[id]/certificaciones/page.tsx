import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { ListViewToggle } from "@/components/ui/list-view-toggle";
import { ListSectionSkeleton } from "@/components/ui/list-section-skeleton";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import {
  CertificationListSection,
  ContractSheetDialog,
  NewCertificationDialog,
} from "@/features/certifications";
import { getCurrentUser } from "@/lib/auth";
import { can } from "@bloqer/domain";
import {
  canViewBudgetsArea,
  getTenantModuleGate,
  listBudgetsByProject,
  listCertificationsByProject,
  listContractSheetOptions,
  pickPrincipalContractualBudget,
  getProjectShellInfo,
  ServiceError,
} from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import {
  createCertificationAction,
  listPublishedContractSheetsAction,
  previewContractSheetAction,
  publishContractSheetAction,
} from "./actions";

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ create?: string }>;
}

export default async function CertificacionesPage({ params, searchParams }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id } = await params;
  const sp = await searchParams;
  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  let project;
  try {
    project = await getProjectShellInfo(id, ctx);
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN"))
      notFound();
    throw err;
  }

  const gate = await getTenantModuleGate(ctx);
  if (!gate.isEnabled("CERTIFICATIONS") || !can(ctx.roles, "VIEW", "CERTIFICATIONS")) notFound();
  const canReadBases =
    gate.isEnabled("BUDGETS") &&
    canViewBudgetsArea(ctx.roles) &&
    can(ctx.roles, "EDIT", "CERTIFICATIONS");
  const canCreate = canReadBases && project.status === "ACTIVE";
  const [certs, allBudgets] = await Promise.all([
    listCertificationsByProject(id, ctx),
    canReadBases ? listBudgetsByProject(id, ctx) : [],
  ]);

  const contractualBudgets = allBudgets.filter(
    (b) => b.status === "APPROVED" || b.status === "CLOSED",
  );
  const options =
    contractualBudgets.length && gate.isEnabled("CONTRACTS") && can(ctx.roles, "VIEW", "CONTRACTS")
      ? await listContractSheetOptions(id, ctx).catch((error: unknown) => {
          if (error instanceof ServiceError && error.code === "FORBIDDEN") return null;
          throw error;
        })
      : null;
  const usedBudgets = new Set(
    certs
      .filter((c) => !c.contractSheetId && ["DRAFT", "ISSUED", "APPROVED"].includes(c.status))
      .map((c) => c.budgetId),
  );
  const eligibleBudgets = contractualBudgets.map((b) => {
    const sheets = options?.sheets.filter((sheet) => sheet.budgetId === b.id) ?? [];
    const original = sheets.find((sheet) => !sheet.addendumId);
    const contract = options?.contracts.find((row) => row.id === original?.contractId);
    // Keep signed amendments in the service's effective date / signature order, including
    // missing sheets. A missing version must never silently fall back to an older one.
    const versions =
      original && contract
        ? [
            ...contract.addenda.map((row) => ({
              sheetId: sheets.find((s) => s.addendumId === row.id)?.id,
              effectiveDate: row.effectiveDate,
              amount: row.afterAmount,
              amended: true,
            })),
            {
              sheetId: original.id,
              effectiveDate: original.effectiveDate,
              amount: original.amount,
              amended: false,
            },
          ]
        : [];
    return {
      id: b.id,
      name: b.name,
      versionNumber: b.versionNumber,
      status: b.status,
      currency: b.currency,
      isAddendum: Boolean(b.parentBudgetId),
      operationalInUse: usedBudgets.has(b.id),
      versions,
    };
  });
  const sheetBudgets = eligibleBudgets.filter(
    (b) => b.versions.length || (options?.canPublish && !usedBudgets.has(b.id)),
  );
  const defaultBudget = pickPrincipalContractualBudget(contractualBudgets);
  const showSheet = options && (options.canPublish || sheetBudgets.length > 0);
  const sheetActions =
    showSheet && options
      ? {
          options,
          onRead: listPublishedContractSheetsAction.bind(null, id),
          onPreview: options.canPublish ? previewContractSheetAction.bind(null, id) : undefined,
          onPublish: options.canPublish ? publishContractSheetAction.bind(null, id) : undefined,
        }
      : undefined;
  const emptyDescription = !canCreate
    ? undefined
    : !eligibleBudgets.length
      ? "Para certificar necesitás un presupuesto aprobado o cerrado."
      : [
          eligibleBudgets.every((b) => b.versions.length > 0)
            ? "El presupuesto oficial ya está publicado. En «Nueva certificación» indicá el período para usar la versión que corresponde."
            : options?.canPublish
              ? "En «Nueva certificación» elegí la cotización de Bloqer o cargá el presupuesto oficial si cambian las partidas o los importes."
              : "",
          "Empezá por el período más antiguo que quieras cargar.",
        ]
          .filter(Boolean)
          .join(" ");

  const serialized = certs.map((c) => ({
    id: c.id,
    projectId: id,
    code: c.code,
    periodStart: c.periodStart,
    periodEnd: c.periodEnd,
    issueDate: c.issueDate,
    basisLabel: c.contractSheetId ? "Planilla contractual" : "Presupuesto del proyecto",
    status: c.status,
    totalAmount: c.totalAmount,
    currency: c.currency,
  }));

  return (
    <PageShell variant="default" className="space-y-6">
      <ProjectPageHeader
        title="Certificaciones"
        subtitle={`${serialized.length} ${serialized.length === 1 ? "certificación" : "certificaciones"}`}
        actions={
          <>
            {serialized.length > 0 && (
              <Suspense fallback={null}>
                <ListViewToggle storageKey={`certificaciones-${id}`} />
              </Suspense>
            )}
            {sheetActions ? (
              <ContractSheetDialog
                projectId={id}
                budgets={sheetBudgets}
                defaultBudgetId={defaultBudget?.id}
                {...sheetActions}
              />
            ) : null}
            {canCreate ? (
              <Suspense fallback={null}>
                <NewCertificationDialog
                  projectId={id}
                  budgets={eligibleBudgets}
                  sheetSetup={options?.canPublish ? sheetActions : undefined}
                  defaultBudgetId={defaultBudget?.id}
                  onSubmit={createCertificationAction.bind(null, id)}
                  defaultOpen={sp.create === "1"}
                />
              </Suspense>
            ) : null}
          </>
        }
      />

      <Suspense fallback={<ListSectionSkeleton />}>
        <CertificationListSection
          certifications={serialized}
          projectId={id}
          emptyDescription={emptyDescription}
        />
      </Suspense>
    </PageShell>
  );
}
