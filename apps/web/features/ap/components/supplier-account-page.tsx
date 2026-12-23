import { ArrowLeft, ArrowUpRight, Search } from "lucide-react";
import Form from "next/form";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { getProjectShellInfo, getSupplierAccount, ServiceError } from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { KpiStatCard } from "@/components/ui/kpi-stat-card";
import { KpiStatGrid } from "@/components/ui/kpi-stat-grid";
import { Pagination } from "@/components/ui/pagination";
import { formatMoneyAmount, isPositiveMoneyAmount } from "@/lib/format-money";
import { parsePage } from "@/lib/parse-page";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";
import { apBase, supplierAccountHref } from "../lib/supplier-account-links";
import { SupplierAccounts, SupplierAccountRows } from "./supplier-account-rows";

export type SupplierAccountQuery = {
  proveedor?: string;
  empresa?: string;
  moneda?: string;
  obra?: string;
  buscar?: string;
  vista?: string;
  desde?: string;
  hasta?: string;
  page?: string;
};

const filterStyle = "grid min-w-0 gap-1.5 text-xs font-medium text-muted-foreground";
const secondaryLink =
  "inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground hover:underline";
const action = "min-h-11 md:min-h-10";

export async function SupplierAccountPage({ projectId, query }: { projectId?: string; query: SupplierAccountQuery }) {
  const ctx = await buildTenantServiceContext();
  if (!ctx) redirect("/login");
  const path = supplierAccountHref(projectId);
  const base = apBase(projectId);
  const view = query.vista === "movimientos" ? "movements" : query.vista === "anticipos" ? "advances" : "open";
  const site = projectId ? undefined : query.obra;
  let data, project;
  try {
    if (Object.values(query).some((value) => typeof value !== "string" && value !== undefined)) {
      throw new ServiceError("VALIDATION", "Hay filtros repetidos. Volvé a elegir la cuenta.");
    }
    [data, project] = await Promise.all([
      getSupplierAccount(ctx, {
        projectId,
        supplierContactId: query.proveedor,
        companyId: query.empresa,
        currency: query.moneda,
        site,
        search: query.buscar,
        view,
        from: query.desde,
        to: query.hasta,
        page: parsePage(query.page),
      }),
      projectId ? getProjectShellInfo(projectId, ctx) : null,
    ]);
  } catch (error) {
    if (error instanceof ServiceError && (error.code === "FORBIDDEN" || error.code === "NOT_FOUND")) notFound();
    if (error instanceof ServiceError && (error.code === "CONFLICT" || error.code === "VALIDATION")) {
      const retry =
        error.code === "VALIDATION" &&
        typeof query.proveedor === "string" &&
        query.proveedor &&
        typeof query.empresa === "string" &&
        typeof query.moneda === "string"
          ? supplierAccountHref(projectId, {
              supplierContactId: query.proveedor,
              companyId: query.empresa,
              currency: query.moneda,
            })
          : path;
      return (
        <PageShell variant="default" className="space-y-4">
          <h1 className="text-2xl font-bold">Cuenta corriente de proveedores</h1>
          <p role="alert" className="rounded-lg border border-destructive/40 p-4 text-sm">
            {error.message}
          </p>
          <Link className="underline" href={retry}>
            Volver a la consulta
          </Link>
        </PageShell>
      );
    }
    throw error;
  }
  const account = data.selected;
  const scopeLabel =
    project?.name ??
    data.sites.find((p) => p.id === site)?.name ??
    (site ? "Selección sin datos" : "Empresa y obras autorizadas");
  const siteField = !projectId && (site || data.sites.length > 1) && (
    <label className={filterStyle}>
      Obra
      <select
        key={site}
        name="obra"
        defaultValue={site ?? ""}
        className="h-11 w-full min-w-0 max-w-xs rounded-md border border-input bg-background px-3 text-sm font-normal text-foreground md:h-10"
      >
        <option value="">Empresa y obras autorizadas</option>
        {site && !data.sites.some((p) => p.id === site) && <option value={site}>Sin datos para esta obra</option>}
        {data.sites.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </label>
  );
  const pagination = data.total > data.pageSize && (
    <Suspense fallback={null}>
      <Pagination total={data.total} pageSize={data.pageSize} page={data.page} />
    </Suspense>
  );
  const all = path + (site ? "?obra=" + encodeURIComponent(site) : "");
  if (!account) {
    return (
      <PageShell variant="default" className="space-y-5" breadcrumbLabel="Cuenta corriente">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Cuenta corriente de proveedores</h1>
            <p className="mt-1 text-sm text-muted-foreground">{scopeLabel}</p>
          </div>
          <Button asChild variant="outline" className={action}>
            <Link href={base + "/cuentas-por-pagar"}>Cuentas por pagar</Link>
          </Button>
        </header>
        <Form action={path} className="flex min-w-0 flex-wrap items-end gap-3">
          {query.proveedor ? (
            <>
              <input type="hidden" name="proveedor" value={query.proveedor} />
              {query.empresa && <input type="hidden" name="empresa" value={query.empresa} />}
              {query.moneda && <input type="hidden" name="moneda" value={query.moneda} />}
              {data.accounts[0] && (
                <span className="self-center text-sm font-medium [overflow-wrap:anywhere]">
                  {data.accounts[0].name}
                </span>
              )}
              {siteField}
              {siteField && (
                <Button type="submit" variant="outline" className={action}>
                  Aplicar
                </Button>
              )}
              <Link className={secondaryLink} href={all}>
                Cambiar proveedor
              </Link>
            </>
          ) : (
            <>
              <label className={`${filterStyle} w-full sm:max-w-lg sm:flex-1`}>
                Buscar proveedor
                <Input
                  name="buscar"
                  type="search"
                  key={query.buscar}
                  defaultValue={query.buscar}
                  placeholder="Nombre, empresa o moneda"
                  className="h-11 text-foreground md:h-10"
                />
              </label>
              {query.empresa && <input type="hidden" name="empresa" value={query.empresa} />}
              {query.moneda && <input type="hidden" name="moneda" value={query.moneda} />}
              {siteField}
              <Button type="submit" className={action}>
                <Search className="size-4" aria-hidden />
                Buscar
              </Button>
              {(query.empresa || query.moneda || query.buscar || site) && (
                <Link className={secondaryLink} href={path}>
                  Limpiar filtros
                </Link>
              )}
            </>
          )}
        </Form>
        {data.total > 0 && (
          <p className="text-sm text-muted-foreground">
            {data.total === 1 ? "1 cuenta" : `${data.total} cuentas`} · Elegí una cuenta para ver sus comprobantes y
            movimientos. Cada empresa y moneda se consulta por separado.
          </p>
        )}
        {data.total ? (
          <SupplierAccounts data={data} projectId={projectId} site={site} />
        ) : (
          <div role="status" className="rounded-xl border bg-card px-5 py-8 text-sm">
            No hay comprobantes con cuenta por pagar ni anticipos para esta selección.
          </div>
        )}
        {pagination}
      </PageShell>
    );
  }

  const detail = supplierAccountHref(projectId, account) + (site ? "&obra=" + encodeURIComponent(site) : "");
  const amount = (value: string) => formatMoneyAmount(value, account.currency);
  const identity = (
    <>
      <input type="hidden" name="proveedor" value={account.supplierContactId} />
      <input type="hidden" name="empresa" value={account.companyId} />
      <input type="hidden" name="moneda" value={account.currency} />
    </>
  );
  const tabs = [
    ["open", "Pendientes", detail],
    ["movements", "Movimientos", detail + "&vista=movimientos"],
    ["advances", "Anticipos", detail + "&vista=anticipos"],
  ] as const;

  const pendingCount =
    account.openCount === 1 ? "1 comprobante pendiente" : `${account.openCount} comprobantes pendientes`;
  return (
    <PageShell variant="default" className="space-y-3 sm:space-y-4" breadcrumbLabel="Cuenta corriente">
      <header className="min-w-0 [overflow-wrap:anywhere]">
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <Link className={secondaryLink} href={all}>
            <ArrowLeft aria-hidden className="size-4" />
            Cambiar proveedor
          </Link>
          {data.canSeeContact && (
            <Link className={secondaryLink} href={`/directorio/${account.supplierContactId}`}>
              Ver contacto
              <ArrowUpRight aria-hidden className="size-4" />
            </Link>
          )}
        </div>
        <div className="flex min-w-0 flex-wrap items-end justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Cuenta corriente · {account.currency}
            </p>
            <h1 className="mt-1 text-xl font-bold tracking-tight sm:text-2xl">{account.name}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {account.company} · {scopeLabel}
            </p>
          </div>
          {siteField && (
            <Form action={path} className="flex w-full min-w-0 items-end gap-2 sm:w-auto">
              {identity}
              {query.vista && <input type="hidden" name="vista" value={query.vista} />}
              {view === "movements" && (
                <>
                  <input type="hidden" name="desde" value={query.desde ?? ""} />
                  <input type="hidden" name="hasta" value={query.hasta ?? ""} />
                </>
              )}
              {siteField}
              <Button type="submit" variant="outline" className={action}>
                Aplicar
              </Button>
            </Form>
          )}
        </div>
      </header>
      <section
        aria-label="Saldos de hoy"
        className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border text-xs text-muted-foreground tabular-nums [overflow-wrap:anywhere] sm:hidden"
      >
        <Link className="col-span-2 bg-card px-4 py-3" href={detail}>
          Saldo a pagar
          <strong className="block text-2xl font-semibold tracking-tight text-foreground">
            {amount(account.balance)}
          </strong>
          {pendingCount}
        </Link>
        <div className="bg-card px-4 py-3">
          Vencido
          <strong
            className={`mt-1 block text-base font-semibold ${account.overdueCount ? "text-destructive" : "text-foreground"}`}
          >
            {amount(account.overdue)}
          </strong>
        </div>
        <Link className="bg-card px-4 py-3" href={detail + "&vista=anticipos"}>
          Anticipos disponibles
          <strong className="mt-1 block text-base font-semibold text-foreground">{amount(account.available)}</strong>
        </Link>
      </section>
      <KpiStatGrid columns={3} title={null} className="hidden sm:block sm:[&>div]:grid-cols-3 [overflow-wrap:anywhere]">
        <KpiStatCard
          compact
          label="Saldo a pagar"
          value={amount(account.balance)}
          href={detail}
          helper={pendingCount}
          variant="highlight"
        />
        <KpiStatCard
          compact
          label="Vencido"
          value={amount(account.overdue)}
          tone={account.overdueCount ? "danger" : "default"}
          helper={account.overdueCount ? "Incluido en el saldo a pagar" : "Sin deuda vencida"}
        />
        <KpiStatCard
          compact
          label="Anticipos disponibles"
          value={amount(account.available)}
          href={detail + "&vista=anticipos"}
          tone={isPositiveMoneyAmount(account.available) ? "success" : "default"}
          helper="Se aplican a la OC de origen"
        />
      </KpiStatGrid>
      <details className="rounded-lg border bg-card px-4 text-sm">
        <summary className="cursor-pointer py-3 font-medium">Cómo se calcula el saldo de hoy</summary>
        <dl className="grid gap-3 border-t py-4 tabular-nums sm:grid-cols-2 lg:grid-cols-4">
          {[
            ["Facturas y notas de débito", account.original],
            ["Pagos", account.paid],
            ["Notas de crédito", account.credited],
            ["Anticipos aplicados", account.applied],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="font-semibold">{amount(value!)}</dd>
            </div>
          ))}
        </dl>
        <p className="pb-4 text-xs text-muted-foreground">
          Del total de comprobantes vigentes se descuentan los pagos, las notas de crédito y los anticipos aplicados.
          Incluye facturas de subcontratos. Los anticipos disponibles quedan en su orden.
        </p>
      </details>
      <section className="min-w-0 overflow-hidden rounded-xl border bg-card">
        <nav aria-label="Cuenta del proveedor" className="flex gap-3 overflow-x-auto border-b px-3 sm:gap-6 sm:px-5">
          {tabs.map(([key, label, href]) => (
            <Link
              key={key}
              href={href}
              scroll={false}
              prefetch={false}
              aria-current={key === view ? "page" : undefined}
              className={`flex min-h-12 items-center gap-1.5 whitespace-nowrap border-b-2 text-sm font-medium ${key === view ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}
            >
              {label}
              {key !== "movements" && (
                <span className="hidden rounded-md bg-muted px-1.5 text-xs tabular-nums sm:inline">
                  {key === "open" ? account.openCount : account.advanceCount}
                </span>
              )}
            </Link>
          ))}
        </nav>
        {view === "movements" && (
          <div className="space-y-2 border-b p-4">
            <Form action={path} scroll={false} className="flex flex-wrap items-end gap-2">
              {identity}
              {site && <input type="hidden" name="obra" value={site} />}
              <input type="hidden" name="vista" value="movimientos" />
              <label className={filterStyle}>
                Desde
                <Input
                  className={action}
                  type="date"
                  name="desde"
                  key={"from" + query.desde}
                  defaultValue={query.desde}
                />
              </label>
              <label className={filterStyle}>
                Hasta
                <Input
                  className={action}
                  type="date"
                  name="hasta"
                  key={"to" + query.hasta}
                  defaultValue={query.hasta}
                />
              </label>
              <Button type="submit" variant="outline" className={action}>
                Filtrar
              </Button>
              {(query.desde || query.hasta) && (
                <Link scroll={false} className={secondaryLink} href={detail + "&vista=movimientos"}>
                  Todo el historial
                </Link>
              )}
            </Form>
            <p className="text-xs text-muted-foreground">
              El período filtra los movimientos. Los indicadores mantienen el saldo de hoy.
              {!data.canSeeCash && " El detalle de devoluciones requiere acceso a Tesorería."}
            </p>
          </div>
        )}
        <div className="divide-y">
          <SupplierAccountRows data={data} />
        </div>
        {view === "open" && !data.total && (
          <div className="flex justify-center pb-4">
            <Button asChild variant="outline" className={action}>
              <Link scroll={false} href={detail + "&vista=movimientos"}>
                Ver movimientos
              </Link>
            </Button>
          </div>
        )}
        {view === "advances" && projectId && (
          <div className="border-t px-4 py-2">
            <Link className={secondaryLink} href={base + "/anticipos-proveedor"}>
              Anticipos de la obra
              <ArrowUpRight aria-hidden className="size-4" />
            </Link>
          </div>
        )}
      </section>
      {pagination}
    </PageShell>
  );
}
