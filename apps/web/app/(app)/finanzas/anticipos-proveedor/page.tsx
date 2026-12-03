import { notFound, redirect } from "next/navigation";
import { getSupplierAdvanceStatement, ServiceError } from "@bloqer/services";
import { toIsoDateInTimeZone } from "@bloqer/utils";
import { PageShell } from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import { SupplierAdvanceStatement } from "@/features/ap/components/supplier-advance-statement";
import { parsePage } from "@/lib/parse-page";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

export default async function SupplierAdvanceCompanyPage({ searchParams }: { searchParams: Promise<{ proveedor?: string; page?: string }> }) {
  const [ctx, query] = await Promise.all([buildTenantServiceContext(), searchParams]);
  if (!ctx) redirect("/login");
  try {
    const statement = await getSupplierAdvanceStatement(ctx, { supplierContactId: query.proveedor, page: parsePage(query.page) });
    return <PageShell variant="default" className="space-y-5">
      <h1 className="text-2xl font-semibold">Estado de anticipos por proveedor</h1>
      <form className="flex flex-wrap items-end gap-2"><label className="grid gap-1 text-sm">Proveedor
        <select name="proveedor" defaultValue={query.proveedor ?? ""} className="h-10 rounded-md border bg-background px-3">
          <option value="">Todos los proveedores</option>{statement.suppliers.map(s => <option key={s.id} value={s.id}>{s.legalName}</option>)}
        </select></label><Button type="submit" variant="outline">Filtrar</Button></form>
      <SupplierAdvanceStatement statement={statement} canOperate={false} today={toIsoDateInTimeZone()} />
    </PageShell>;
  } catch (error) {
    if (error instanceof ServiceError && error.code === "FORBIDDEN") notFound();
    throw error;
  }
}
