import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { receiptOrderItems } from "@/features/procurement/lib/receipt-quantities";
import { ReceiptCreateComposer } from "@/features/procurement/components/receipt-create-composer";
import { receiptReadFailure } from "@/features/procurement/components/receipt-read-failure";
import { getCurrentUser } from "@/lib/auth";
import {
  canEditPurchaseReceipts,
  findActiveDraftReceiptId,
  getPoLinesForReceiptForm,
  getProjectShellInfo,
  getPurchaseOrderById,
  listWarehouses,
  ServiceError,
} from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";

interface PageProps {
  params: Promise<{ id: string; poId: string }>;
}

export default async function NuevaRecepcionPage({ params }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id, poId } = await params;
  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  const poHref = `/proyectos/${id}/ordenes-compra/${poId}`;

  // Deep-links from Pendientes/campana ([D-094]) land here; only receivers may use the form.
  if (!canEditPurchaseReceipts(ctx.roles)) {
    redirect(poHref);
  }

  let order, project;
  try {
    [order, project] = await Promise.all([getPurchaseOrderById(poId, ctx), getProjectShellInfo(id, ctx)]);
  } catch (err) {
    return receiptReadFailure(err, id);
  }

  if (order.projectId !== id) notFound();
  const orderCtx = { ...ctx, companyId: order.companyId };

  if (
    project.status !== "ACTIVE" ||
    order.balanceClosure ||
    !["CONFIRMED", "PARTIALLY_RECEIVED"].includes(order.status)
  ) {
    redirect(poHref);
  }

  // The client resumes an existing draft on entry. Revalidating this route after
  // creation must not redirect away from its still-mounted evidence upload queue.
  let draftId, formLines;
  try {
    draftId = await findActiveDraftReceiptId(poId, orderCtx);
    formLines = await getPoLinesForReceiptForm(
      poId,
      order.lines,
      orderCtx,
      draftId ? { excludeReceiptId: draftId } : undefined,
    );
  } catch (err) {
    return receiptReadFailure(err, id);
  }

  // Warehouse list needs INVENTORY module + VIEW; receipt itself does not (warehouse optional).
  // Never 404 the receive form when deposits are unavailable.
  let warehouseOptions: Array<{ id: string; name: string }> = [];
  try {
    const warehouses = await listWarehouses({ status: "ACTIVE", companyId: order.companyId }, orderCtx);
    warehouseOptions = warehouses
      .filter((warehouse) => warehouse.projectId == null || warehouse.projectId === id)
      .map((w) => ({ id: w.id, name: w.name }));
  } catch (err) {
    if (!(err instanceof ServiceError && (err.code === "FORBIDDEN" || err.code === "NOT_FOUND"))) {
      throw err;
    }
  }

  return (
    <PageShell variant="default" className="space-y-4" breadcrumbSegmentLabels={{ [poId]: order.code }}>
      <header className="mx-auto max-w-4xl space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold tracking-tight">Nueva recepción</h1>
          <Link
            href={poHref}
            className="inline-flex min-h-10 items-center text-sm font-medium text-primary hover:underline"
          >
            Ver {order.code}
          </Link>
        </div>
        <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
          {project.name}
          {order.companyName && ` · ${order.companyName}`}
        </p>
      </header>

      <ReceiptCreateComposer
        key={`${id}:${poId}`}
        projectId={id}
        purchaseOrderId={poId}
        purchaseOrderCode={order.code}
        supplierName={order.supplierName}
        poLines={receiptOrderItems(formLines)}
        warehouseOptions={warehouseOptions}
        existingDraftReceiptId={draftId}
      />
    </PageShell>
  );
}
