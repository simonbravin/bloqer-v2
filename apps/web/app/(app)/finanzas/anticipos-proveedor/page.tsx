import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSupplierAdvanceStatement, ServiceError } from "@bloqer/services";
import { toIsoDateInTimeZone } from "@bloqer/utils";
import { PageShell } from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import { SupplierAdvanceStatement } from "@/features/ap/components/supplier-advance-statement";
import { parsePage } from "@/lib/parse-page";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

export default async function SupplierAdvanceCompanyPage({
  searchParams,
}: {
  searchParams: Promise<{ proveedor?: string; page?: string }>;
}) {
  const [ctx, query] = await Promise.all([buildTenantServiceContext(), searchParams]);
  if (!ctx) redirect("/login");
  if (Object.values(query).some((value) => Array.isArray(value))) notFound();
  try {
    const statement = await getSupplierAdvanceStatement(ctx, {
      supplierContactId: query.proveedor,
      page: parsePage(query.page),
    });
    return (
      <PageShell variant="default" className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold">Estado de anticipos por proveedor</h1>
          <Button variant="outline" asChild>
            <Link
              href={
                query.proveedor
                  ? `/finanzas/cuentas-por-pagar/proveedores?proveedor=${encodeURIComponent(query.proveedor)}`
                  : "/finanzas/cuentas-por-pagar/proveedores"
              }
            >
              Cuenta corriente
            </Link>
          </Button>
        </div>
        <form className="flex flex-wrap items-end gap-2">
          <label className="grid min-w-0 gap-1 text-sm">
            Proveedor
            <select
              name="proveedor"
              defaultValue={query.proveedor ?? ""}
              className="h-11 w-full min-w-0 rounded-md border bg-background px-3"
            >
              <option value="">Todos los proveedores</option>
              {statement.suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.legalName}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" variant="outline">
            Filtrar
          </Button>
        </form>
        <SupplierAdvanceStatement statement={statement} canOperate={false} today={toIsoDateInTimeZone()} />
      </PageShell>
    );
  } catch (error) {
    if (error instanceof ServiceError && error.code === "FORBIDDEN") notFound();
    if (error instanceof ServiceError && error.code === "CONFLICT") {
      return (
        <PageShell variant="default" className="space-y-4">
          <h1 className="text-xl font-semibold">Anticipos a proveedores</h1>
          <p role="alert">
            Hay datos incompatibles en los anticipos. Revisá la obra, la empresa y la orden de origen antes de
            continuar.
          </p>
        </PageShell>
      );
    }
    throw error;
  }
}
