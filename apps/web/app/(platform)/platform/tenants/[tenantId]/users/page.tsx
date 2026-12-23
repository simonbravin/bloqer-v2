import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { freshLogin, listPlatformTenantUsers, ServiceError } from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import { getPlatformServiceContext } from "@/lib/platform-service-context";
import { formatMembershipStatusLabel, formatUserAccountStatusLabel } from "@/lib/tenant-status-label";
import { formatUserRoleList } from "@/lib/user-role-label";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { AccountAccessDialog } from "./account-access-dialog";

interface PageProps {
  params: Promise<{ tenantId: string }>;
}

export default async function PlatformTenantUsersPage({ params }: PageProps) {
  const session = await getSession();
  if (!session?.user?.id) redirect("/login");
  const { tenantId } = await params;
  const ctx = await getPlatformServiceContext(session.user.id);
  let rows;
  try {
    rows = await listPlatformTenantUsers(tenantId, ctx);
  } catch (e) {
    if (e instanceof ServiceError && (e.code === "NOT_FOUND" || e.code === "FORBIDDEN")) notFound();
    throw e;
  }

  const hasOwner = rows.some(
    (r) => r.membershipStatus === "ACTIVE" && r.userStatus === "ACTIVE" && r.roles.includes("OWNER"),
  );

  return (
    <PageShell variant="default" className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Usuarios</h1>
          <p className="text-sm text-muted-foreground">Membresías activas e inactivas del tenant.</p>
        </div>
        <Button asChild size="sm">
          <Link href={`/platform/tenants/${tenantId}/invitations/new`}>
            {hasOwner ? "Invitar usuario" : "Invitar propietario"}
          </Link>
        </Button>
      </div>
      <div className="rounded-xl border bg-card shadow-sm">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Email</TableHead>
              <TableHead>Nombre</TableHead>
              <TableHead>Roles</TableHead>
              <TableHead>Membresía</TableHead>
              <TableHead>Acceso</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="py-8 text-center text-sm text-muted-foreground">
                  Sin usuarios.{" "}
                  <Link
                    href={`/platform/tenants/${tenantId}/invitations/new`}
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    Enviar invitación
                  </Link>
                </TableCell>
              </TableRow>
            ) : (
              rows.map((r) => (
                <TableRow key={r.membershipId}>
                  <TableCell>{r.email}</TableCell>
                  <TableCell>{r.name ?? "—"}</TableCell>
                  <TableCell className="text-xs">{formatUserRoleList(r.roles)}</TableCell>
                  <TableCell>
                    {formatMembershipStatusLabel(r.membershipStatus)}
                    {r.userStatus !== "ACTIVE" ? (
                      <p className="mt-1 text-xs text-destructive">Cuenta: {formatUserAccountStatusLabel(r.userStatus)}</p>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    {r.access.unavailable ? (
                      <span className="text-xs text-muted-foreground">{r.access.unavailable}</span>
                    ) : (
                      <AccountAccessDialog
                        canChangeEmail={r.access.canChangeEmail}
                        tenantId={tenantId}
                        membershipId={r.membershipId}
                        userId={r.userId}
                        email={r.email}
                        operatorId={session.user.id}
                        operatorEmail={session.user.email ?? ""}
                        fresh={freshLogin(session.user)}
                      />
                    )}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </PageShell>
  );
}
