import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { Pagination } from "@/components/ui/pagination";
import { ListSectionSkeleton } from "@/components/ui/list-section-skeleton";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { ProjectFinanceListHeaderActions } from "@/features/projects/components/project-finance-list-header-actions";
import { NewFiscalNoteDialog } from "@/features/finance/components/new-fiscal-note-dialog";
import { ReportExportActions } from "@/features/reports/report-export-actions";
import {
  NewProjectSalesInvoiceDialog,
  SalesInvoiceListFilters,
  SalesInvoiceListSection,
  type ClientOption,
  type SalesInvoiceListItem,
  type TreasuryAccountOption,
} from "@/features/sales-invoices";
import { getCurrentUser } from "@/lib/auth";
import { can, isFiscalDocumentKind } from "@bloqer/domain";
import { isStorageConfigured } from "@bloqer/config";
import {
  canEditArArea,
  getCompanyFiscalContext,
  getProjectShellInfo,
  getTenantModuleGate,
  listAllContacts,
  listInvoicesByProject,
  listSelectableTreasuryAccounts,
  ServiceError,
} from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import { parsePage } from "@/lib/parse-page";
import { toContactPickerOption } from "@/lib/searchable-options";
import { getActiveProjectInvoiceClient } from "@/features/sales-invoices/project-invoice-client";
import { fiscalDocumentListEmptyCopy } from "@/features/finance/lib/fiscal-document-list-empty";

const PAGE_SIZE = 20;

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    page?: string;
    create?: string;
    class?: string;
    kind?: string;
    search?: string;
  }>;
}

export default async function FacturasPage({ params, searchParams }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id } = await params;
  const sp = await searchParams;
  const page = parsePage(sp.page);
  const documentKind = isFiscalDocumentKind(sp.kind) ? sp.kind : undefined;
  const search = sp.search?.trim() || undefined;
  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  let shell: Awaited<ReturnType<typeof getProjectShellInfo>>;
  try {
    shell = await getProjectShellInfo(id, ctx);
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  let invoicesResult;
  try {
    invoicesResult = await listInvoicesByProject(id, ctx, {
      page,
      pageSize: PAGE_SIZE,
      class: sp.class,
      documentKind,
      search,
    });
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  const invoices = invoicesResult.data;
  const invoicesTotal = invoicesResult.total;

  const items: SalesInvoiceListItem[] = invoices.map((inv) => ({
    id: inv.id,
    projectId: inv.projectId,
    code: inv.code,
    issueDate: inv.issueDate,
    dueDate: inv.dueDate,
    status: inv.status,
    totalAmount: inv.totalAmount,
    currency: inv.currency,
    clientName: inv.clientName,
    invoiceLetter: inv.invoiceLetter,
    documentKind: inv.documentKind,
    classCode: inv.classCode,
    classLabel: inv.classLabel,
    classFamily: inv.classFamily,
  }));

  const canCreate = canEditArArea(ctx.roles);
  let clients: ClientOption[] = [];
  let treasuryAccounts: TreasuryAccountOption[] = [];
  let canCollectNow = false;
  let companyCountry: string | null = null;
  let companyIvaCondition: string | null = null;

  if (canCreate) {
    const gate = await getTenantModuleGate(ctx);
    if (gate.isEnabled("DIRECTORY") && can(ctx.roles, "VIEW", "DIRECTORY")) {
      const contacts = await listAllContacts({ role: "CLIENT", status: "ACTIVE" }, ctx);
      clients = contacts.map(toContactPickerOption);
    } else {
      const projectClient = await getActiveProjectInvoiceClient(id, ctx, false);
      clients = projectClient ? [projectClient] : [];
    }

    try {
      const fiscal = await getCompanyFiscalContext(ctx, shell.companyId);
      if (fiscal) {
        companyCountry = fiscal.country;
        companyIvaCondition = fiscal.ivaCondition;
      }
    } catch {
      /* keep defaults */
    }

    canCollectNow = gate.isEnabled("TREASURY") && can(ctx.roles, "EDIT", "TREASURY");

    if (canCollectNow) {
      try {
        const accountsResult = await listSelectableTreasuryAccounts(ctx);
        treasuryAccounts = accountsResult
          .filter(
            (a) =>
              a.status === "ACTIVE" &&
              (!ctx.companyId || !a.companyId || a.companyId === ctx.companyId),
          )
          .map((a) => ({
            id: a.id,
            label: `${a.name} (${a.currency})`,
            currency: a.currency,
          }));
      } catch {
        treasuryAccounts = [];
      }
    }
  }

  const hasExtraFilters = Boolean(search || sp.class || documentKind);
  const emptyCopy = fiscalDocumentListEmptyCopy({
    kind: documentKind,
    hasExtraFilters,
    cancelledTabAvailable: false,
  });

  return (
    <PageShell variant="default" className="space-y-6">
      <ProjectPageHeader
        title="Facturas emitidas"
        subtitle={`${invoicesTotal} ${invoicesTotal === 1 ? "comprobante" : "comprobantes"}`}
        actions={
          <ProjectFinanceListHeaderActions
            listViewStorageKey={`facturas-${id}`}
            exportSlot={
              <ReportExportActions
                exportPath={`/api/proyectos/${id}/facturas/export`}
                params={{ search, class: sp.class, kind: documentKind }}
                pdf
                xlsx
                csv={false}
              />
            }
            secondary={{ href: `/proyectos/${id}/cobranzas`, label: "Ver cobranzas" }}
            primarySlot={
              canCreate ? (
                <Suspense fallback={<Button size="sm" disabled>Nueva factura</Button>}>
                  <NewFiscalNoteDialog kind="CREDIT_NOTE" scope="project-ar" projectId={id} />
                  <NewFiscalNoteDialog kind="DEBIT_NOTE" scope="project-ar" projectId={id} />
                  <NewProjectSalesInvoiceDialog
                    projectId={id}
                    clients={clients}
                    companyCountry={companyCountry}
                    companyIvaCondition={companyIvaCondition}
                    treasuryAccounts={treasuryAccounts}
                    canCollectNow={canCollectNow}
                    storageConfigured={isStorageConfigured()}
                    defaultOpen={sp.create === "1"}
                  />
                </Suspense>
              ) : null
            }
          />
        }
      />

      <Suspense fallback={null}>
        <SalesInvoiceListFilters />
      </Suspense>

      <Suspense fallback={<ListSectionSkeleton />}>
        <SalesInvoiceListSection
          invoices={items}
          projectId={id}
          emptyTitle={emptyCopy.title}
          emptyDescription={emptyCopy.description}
        />
      </Suspense>

      <Suspense fallback={null}>
        <Pagination page={page} pageSize={PAGE_SIZE} total={invoicesTotal} />
      </Suspense>
    </PageShell>
  );
}
