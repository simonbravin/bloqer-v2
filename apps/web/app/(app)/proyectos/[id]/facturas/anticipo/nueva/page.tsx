import { notFound, redirect } from "next/navigation";
import { can } from "@bloqer/domain";
import { AdvanceInvoiceForm } from "@/features/sales-invoices";
import { getActiveProjectInvoiceClient } from "@/features/sales-invoices/project-invoice-client";
import { getCurrentUser } from "@/lib/auth";
import {
  canEditArArea,
  getProjectShellInfo,
  getTenantModuleGate,
  listSelectableTreasuryAccounts,
  ServiceError,
} from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function NuevaAnticipoPage({ params }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id: projectId } = await params;
  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  try {
    await getProjectShellInfo(projectId, ctx);
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  const gate = await getTenantModuleGate(ctx);
  if (!gate.isEnabled("AR") || !can(ctx.roles, "VIEW", "AR")) notFound();
  if (!canEditArArea(ctx.roles) || !gate.isEnabled("TREASURY") || !can(ctx.roles, "EDIT", "TREASURY")) {
    redirect(`/proyectos/${projectId}/facturas`);
  }

  const canReadDirectory = gate.isEnabled("DIRECTORY") && can(ctx.roles, "VIEW", "DIRECTORY");
  const [client, accounts] = await Promise.all([
    getActiveProjectInvoiceClient(projectId, ctx, canReadDirectory),
    listSelectableTreasuryAccounts(ctx),
  ]);

  const treasuryAccounts = accounts
    .filter(
      (a) =>
        a.status === "ACTIVE" && (!ctx.companyId || !a.companyId || a.companyId === ctx.companyId),
    )
    .map((a) => ({ id: a.id, name: a.name, currency: a.currency }));

  return (
    <PageShell variant="default" className="space-y-6">
      <div className="flex items-center gap-4">
        <h1 className="text-2xl font-bold tracking-tight">Registrar anticipo de cliente</h1>
      </div>

      <AdvanceInvoiceForm
        projectId={projectId}
        clients={client ? [client] : []}
        accounts={treasuryAccounts}
        defaultClientId={client?.id}
      />
    </PageShell>
  );
}
