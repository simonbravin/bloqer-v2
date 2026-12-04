import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getFieldHome, ServiceError } from "@bloqer/services";
import { getCurrentUser } from "@/lib/auth";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";
import { LAST_PROJECT_COOKIE, isProjectIdValue } from "@/lib/last-project-cookie";
import { getCachedFieldPendingCounts } from "@/lib/rsc-cached-tenant";
import { MobileFieldHome, FieldHomeProjectPreference } from "./mobile-field-home";
import { FieldHomeSkeleton } from "./field-home-skeleton";

export async function FieldHomeLoader() {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");
  const ctx = await buildTenantServiceContext();
  if (!ctx) redirect("/login");

  const jar = await cookies();
  const raw = jar.get(LAST_PROJECT_COOKIE)?.value ?? null;
  const preferred = isProjectIdValue(raw) ? raw : null;

  let home;
  try {
    home = await getFieldHome(ctx, {
      preferredProjectId: preferred,
      pendingCounts: await getCachedFieldPendingCounts(ctx),
    });
  } catch (err) {
    if (err instanceof ServiceError && err.code === "FORBIDDEN") redirect("/login");
    throw err;
  }

  return (
    <>
      <FieldHomeProjectPreference requested={preferred} resolved={home.rememberedProjectId} />
      {home.projects.length === 0 ? (
        <div className="space-y-3" data-testid="field-home-corporate">
          <h1 className="text-xl font-semibold">Inicio</h1>
          <p className="text-sm text-muted-foreground">
            No hay obras para mostrar en Inicio. El tablero corporativo está en escritorio.
          </p>
        </div>
      ) : <MobileFieldHome home={home} />}
    </>
  );
}

export function FieldHomeFallback() {
  return <FieldHomeSkeleton />;
}
