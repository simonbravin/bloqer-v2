import Link from "next/link";
import { Suspense } from "react";
import { can } from "@bloqer/domain";
import { Button } from "@/components/ui/button";
import { ContactListSection } from "@/features/directory/components/contact-list-section";
import { ContactListExportButton } from "@/features/directory/components/contact-list-export-button";
import { ContactFilters } from "@/features/directory/components/contact-filters";
import { getCurrentUser } from "@/lib/auth";
import { canonicalListHref, readListRouteQuery, type ListRouteParams } from "@/lib/list-route-query";
import { listContacts, ServiceError } from "@bloqer/services";
import { redirect } from "next/navigation";
import { PageShell } from "@/components/layout/page-shell";
import { PageListHeader } from "@/components/ui/page-list-header";
import { ListSectionSkeleton } from "@/components/ui/list-section-skeleton";

interface PageProps {
  searchParams: Promise<ListRouteParams>;
}

const PAGE_SIZE = 20;
const VALID_ROLES = ["CLIENT", "SUPPLIER", "SUBCONTRACTOR", "EMPLOYEE", "OTHER"] as const;

export default async function DirectorioPage({ searchParams }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const query = readListRouteQuery(await searchParams, PAGE_SIZE);
  const { params, page, search } = query;
  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  const role = VALID_ROLES.find((value) => value === params.get("role"));
  const statusParam = params.get("status");
  const status = statusParam === "ARCHIVED" ? "ARCHIVED" as const : statusParam === "ALL" ? undefined : "ACTIVE" as const;
  const missingEmail = params.get("missingEmail") === "1";
  const missingPhone = params.get("missingPhone") === "1";
  const hasActiveFilters = Boolean(role || search || missingEmail || missingPhone || statusParam === "ARCHIVED" || statusParam === "ALL");

  const canCreate = can(ctx.roles, "EDIT", "DIRECTORY");
  let result;
  try {
    result = await listContacts({ role, status, search, missingEmail, missingPhone, page, pageSize: PAGE_SIZE }, ctx);
  } catch (err) {
    if (err instanceof ServiceError && err.code === "FORBIDDEN") redirect("/dashboard");
    throw err;
  }
  const { data, total } = result;
  const canonical = canonicalListHref("/directorio", query, PAGE_SIZE, total);
  if (canonical) redirect(canonical);

  // Strip Prisma profiles (Decimal creditLimit) before Client Components — RSC serialization.
  const contacts = data.map(
    ({ clientProfile, supplierProfile, subcontractorProfile, ...contact }) => {
      void clientProfile;
      void supplierProfile;
      void subcontractorProfile;
      return contact;
    },
  );

  return (
    <PageShell variant="default" className="space-y-6">
      <PageListHeader
        title="Directorio"
        subtitle={`${total} ${total === 1 ? "contacto" : "contactos"}`}
        actions={
          <>
            <ContactListExportButton contacts={contacts} />
            {canCreate ? <Button asChild>
              <Link href="/directorio/nuevo">+ Nuevo contacto</Link>
            </Button> : null}
          </>
        }
      />

      <Suspense fallback={<ListSectionSkeleton />}>
        <ContactFilters page={page} pageSize={PAGE_SIZE} total={total}>
          <ContactListSection contacts={contacts} hasActiveFilters={hasActiveFilters} canCreate={canCreate} />
        </ContactFilters>
      </Suspense>
    </PageShell>
  );
}
