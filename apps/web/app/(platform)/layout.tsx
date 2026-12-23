import { redirect } from "next/navigation";
import { isPlatformSuperadmin } from "@bloqer/services";
import { PlatformShell } from "@/components/layout/platform-shell";
import { getSession } from "@/lib/auth";
import { resolveTenantContext } from "@/lib/tenant";

export default async function PlatformGroupLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session?.user?.id) redirect("/login");
  if (!(await isPlatformSuperadmin(session.user.id))) redirect("/dashboard");

  // The optional link back to a workspace must not gate platform administration.
  const tenant = await resolveTenantContext(session.user.id).catch(() => null);
  return (
    <PlatformShell user={session.user} showAppLink={Boolean(tenant)}>
      {children}
    </PlatformShell>
  );
}
