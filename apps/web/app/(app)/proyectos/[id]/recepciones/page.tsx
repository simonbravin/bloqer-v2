import { Search } from "lucide-react";
import { can } from "@bloqer/domain";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ReceiptFilterForm } from "@/features/procurement/components/receipt-filter-form";
import { ReceiptOrderPicker } from "@/features/procurement/components/receipt-order-picker";
import { receiptReadFailure } from "@/features/procurement/components/receipt-read-failure";
import { ListViewToggle } from "@/components/ui/list-view-toggle";
import { ListSectionSkeleton } from "@/components/ui/list-section-skeleton";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { ReportExportActions } from "@/features/reports";
import { PurchaseReceiptListSection } from "@/features/procurement";
import type { PurchaseReceiptListItem } from "@/features/procurement";
import { getCurrentUser } from "@/lib/auth";
import {
  canEditPurchaseReceipts,
  canViewProjectCostControlReport,
  getProjectShellInfo,
  getTenantModuleGate,
  listReceiptOrderOptions,
  listReceiptsByProject,
  ServiceError,
} from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import { receiptQuantitySummary } from "@/features/procurement/lib/receipt-quantities";

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ search?: string; status?: string; view?: string; create?: string }>;
}

const statuses = [
  ["", "Todas"],
  ["DRAFT", "Borradores"],
  ["CONFIRMED", "Confirmadas"],
  ["CANCELLED", "Anuladas"],
] as const;

export default async function RecepcionesPage({ params, searchParams }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const status = statuses.find(([value]) => value === sp.status)?.[0] ?? "";
  const search = typeof sp.search === "string" ? sp.search.trim() : "";
  const base = `/proyectos/${id}`;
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
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  const canReceive = project.status === "ACTIVE" && canEditPurchaseReceipts(ctx.roles);
  let receipts, orders, gate;
  try {
    [receipts, orders, gate] = await Promise.all([
      listReceiptsByProject(id, ctx, { search }),
      canReceive ? listReceiptOrderOptions(id, ctx) : [],
      getTenantModuleGate(ctx),
    ]);
  } catch (err) {
    return receiptReadFailure(err, id);
  }

  const showMaterials =
    gate.isEnabled("BUDGETS") &&
    gate.isEnabled("PROJECTS") &&
    (can(ctx.roles, "VIEW", "PROJECTS") || canViewProjectCostControlReport(ctx.roles));
  const items: PurchaseReceiptListItem[] = receipts
    .filter((r) => !status || r.status === status)
    .map((r) => ({
      id: r.id,
      number: r.number,
      code: r.code,
      companyName: r.companyName,
      purchaseOrderCode: r.purchaseOrderCode,
      purchaseOrderId: r.purchaseOrderId,
      supplierName: r.supplierName,
      receiptDate: r.receiptDate,
      status: r.status,
      receivedByName: r.receivedByName,
      lineCount: r.lines.length,
      quantitySummary: receiptQuantitySummary(r.lines),
    }));

  return (
    <PageShell variant="default" className="space-y-5">
      <ProjectPageHeader
        title="Recepciones"
        subtitle={project.name}
        actions={
          <>
            {showMaterials && (
              <Button asChild variant="outline" className="min-h-11 sm:min-h-10">
                <Link href={`${base}/materiales`}>Materiales</Link>
              </Button>
            )}
            {canReceive && <ReceiptOrderPicker projectId={id} orders={orders} defaultOpen={sp.create === "1"} />}
          </>
        }
      />
      <div className="space-y-3">
        <ReceiptFilterForm path={`${base}/recepciones`}>
          {(sp.view === "cards" || sp.view === "table") && <input type="hidden" name="view" value={sp.view} />}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex w-full min-w-0 max-w-lg items-center gap-2 sm:flex-1">
              <Input
                key={search}
                name="search"
                type="search"
                defaultValue={search}
                className="h-11 min-w-0 sm:h-10"
                aria-label="Buscar recepción por código, OC, proveedor, empresa o responsable"
                placeholder="Recepción, OC o proveedor"
              />
              <Button
                type="submit"
                variant="outline"
                className="h-11 sm:h-10"
                name="status"
                value={status}
                aria-label="Buscar"
              >
                <Search aria-hidden className="size-4" />
                <span className="hidden sm:inline">Buscar</span>
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Suspense fallback={null}>
                <ListViewToggle storageKey={`recepciones-${id}`} />
              </Suspense>
              <ReportExportActions
                exportPath={`/api${base}/recepciones/export`}
                params={{ search, status }}
                pdf
                xlsx
                csv={false}
              />
            </div>
          </div>
          <div
            className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap [@media(max-width:359px)]:grid-cols-1"
            role="group"
            aria-label="Estado de la recepción"
          >
            {statuses.map(([value, label]) => (
              <Button
                key={value}
                name="status"
                type="submit"
                value={value}
                aria-pressed={status === value}
                variant={status === value ? "secondary" : "ghost"}
                className={`h-11 justify-between gap-2 border px-3 text-sm sm:h-10 ${status === value ? "border-primary/40" : "border-border bg-card text-muted-foreground"}`}
              >
                <span className="flex items-center gap-1.5">
                  {value && (
                    <span
                      aria-hidden
                      className={`size-2 rounded-full ${value === "DRAFT" ? "bg-amber-500" : value === "CONFIRMED" ? "bg-emerald-600" : "bg-muted-foreground/60"}`}
                    />
                  )}
                  {label}
                </span>
                <span className="font-semibold tabular-nums text-foreground">
                  {value ? receipts.filter((r) => r.status === value).length : receipts.length}
                </span>
              </Button>
            ))}
            {(status || search) && (
              <Link href={`${base}/recepciones`} className="flex min-h-10 items-center px-2 text-sm underline">
                Limpiar filtros
              </Link>
            )}
          </div>
        </ReceiptFilterForm>
        {!items.length && (status || search) ? (
          <p role="status" className="rounded-lg border p-6 text-sm text-muted-foreground">
            No hay recepciones para estos filtros.
          </p>
        ) : (
          <Suspense fallback={<ListSectionSkeleton />}>
            <PurchaseReceiptListSection receipts={items} projectId={id} />
          </Suspense>
        )}
      </div>
    </PageShell>
  );
}
