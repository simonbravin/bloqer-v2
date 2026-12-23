import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import {
  canEditPurchaseOrders,
  getProjectShellInfo,
  getTenantModuleGate,
  listPurchaseOrdersByProject,
  ServiceError,
  type ServiceContext,
  type TenantModuleGate,
} from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { Button } from "@/components/ui/button";
import { ListSectionSkeleton } from "@/components/ui/list-section-skeleton";
import { ListViewToggle } from "@/components/ui/list-view-toggle";
import { NewPurchaseOrderDialog, type PurchaseOrderListItem } from "@/features/procurement";
import { PurchaseOrderListFilters } from "@/features/procurement/components/purchase-order-list-filters";
import { getCurrentUser } from "@/lib/auth";
import { purchaseEntryBlock } from "@/features/procurement/lib/purchase-entry-access";
import { getNewOrderOptions } from "./new-order-options";

const PO_STATUS_FILTERS = [
  "DRAFT",
  "SUBMITTED",
  "APPROVED",
  "CONFIRMED",
  "PARTIALLY_RECEIVED",
  "RECEIVED",
  "CANCELLED",
] as const;

type PoStatusFilter = (typeof PO_STATUS_FILTERS)[number];

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ status?: string; view?: string; create?: string }>;
}

async function NewOrderAction({ projectId, projectName, ctx, gate, defaultOpen }: {
  gate: TenantModuleGate;
  projectId: string;
  projectName: string;
  ctx: ServiceContext & { companyId: string };
  defaultOpen: boolean;
}) {
  let options;
  try {
    options = await getNewOrderOptions(projectId, ctx, gate);
  } catch (error) {
    if (!(error instanceof ServiceError)) throw error;
    return <p role="status" className="text-sm text-muted-foreground">
      {error.code === "FORBIDDEN"
        ? "Revisá tus permisos para consultar proveedores y partidas de esta obra."
        : "No se pudo preparar la nueva OC. Revisá la obra y sus partidas."}
    </p>;
  }
  return (
    <NewPurchaseOrderDialog
      key={`${ctx.tenantId}:${ctx.companyId}:${projectId}:${ctx.actorUserId}`}
      projectId={projectId}
      projectName={projectName}
      {...options}
      defaultOpen={defaultOpen}
    />
  );
}

export default async function OrdenesCompraPage({ params, searchParams }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id } = await params;
  const sp = await searchParams;
  const statusFilter = PO_STATUS_FILTERS.includes(sp.status as PoStatusFilter)
    ? (sp.status as PoStatusFilter)
    : undefined;

  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  let project;
  let orders;
  try {
    project = await getProjectShellInfo(id, ctx);
    orders = await listPurchaseOrdersByProject(id, ctx);
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  const gate = await getTenantModuleGate(ctx);
  const blocked = purchaseEntryBlock(gate);
  const projectActive = project.status === "ACTIVE";
  const canCreatePo = projectActive && canEditPurchaseOrders(ctx.roles);
  const companyId = ctx.companyId ?? project.companyId;

  const items: PurchaseOrderListItem[] = orders.map((o) => ({
    id: o.id,
    code: o.code,
    companyName: o.companyName,
    supplierName: o.supplierName,
    issueDate: o.issueDate,
    expectedDeliveryDate: o.expectedDeliveryDate,
    totalAmount: o.totalAmount,
    balanceClosed: !!o.balanceClosure,
    currentTotalAmount: o.balanceClosure?.amounts.retained.totalAmount,
    currency: o.currency,
    status: o.status,
    approvedByName: o.approvedByName,
  }));

  const activeCount = items.filter((o) => o.status !== "CANCELLED").length;
  const subtitle = `${activeCount} ${activeCount === 1 ? "orden activa" : "órdenes activas"}`;

  return (
    <PageShell variant="default" className="space-y-6">
      <ProjectPageHeader
        title="Órdenes de compra"
        subtitle={subtitle}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Suspense fallback={null}>
              <ListViewToggle storageKey={`ordenes-compra-${id}`} />
            </Suspense>
            {gate.isEnabled("PROJECTS") && (
              <Button asChild variant="outline" size="sm">
                <Link href={`/proyectos/${id}/compras`}>Tablero de compras</Link>
              </Button>
            )}
            <Button asChild variant="outline" size="sm">
              <Link href={`/proyectos/${id}/solicitudes-compra`}>Solicitudes</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={`/proyectos/${id}/recepciones`}>Recepciones</Link>
            </Button>
            {canCreatePo && companyId && !blocked ? (
              <Suspense fallback={<Button disabled>Nueva OC</Button>}>
                <NewOrderAction projectId={id} projectName={project.name} gate={gate} ctx={{ ...ctx, companyId }} defaultOpen={sp.create === "1"} />
              </Suspense>
            ) : null}
          </div>
        }
      />

      {!projectActive && (
        <p role="status" className="rounded-md border p-3 text-sm text-muted-foreground">
          La obra no está activa. Podés consultar las órdenes de compra.
        </p>
      )}
      {canCreatePo && (blocked || !companyId) && (
        <p role="status" className="rounded-md border p-3 text-sm text-muted-foreground">
          {blocked ?? "Para crear una OC en esta obra compartida, ingresá con un acceso asociado a una empresa."}
        </p>
      )}

      <Suspense fallback={<ListSectionSkeleton />}>
        <PurchaseOrderListFilters
          orders={items}
          projectId={id}
          initialStatus={statusFilter}
        />
      </Suspense>
    </PageShell>
  );
}
