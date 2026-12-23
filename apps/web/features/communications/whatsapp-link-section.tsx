import { getMyWhatsAppLinks, getTenantModuleGate, getWhatsAppLinkAdministration, ServiceError } from "@bloqer/services";
import { getCurrentUser } from "@/lib/auth";
import { MyWhatsAppLinks, WhatsAppLinkInbox } from "./whatsapp-link-panel";

export async function WhatsAppLinkSection({ companyId }: { companyId?: string }) {
  const current = await getCurrentUser();
  const user = current?.session.user;
  const tenant = current?.tenantCtx;
  if (!user?.id || !tenant) return null;
  const ctx = { actorUserId: user.id, tenantId: tenant.tenantId, companyId: tenant.companyId, roles: tenant.roles,
    verifiedLoginAt: user.verifiedLoginAt, loginInstance: user.loginInstance };
  const identity = { user: user.id, tenant: tenant.tenantId, activeCompany: tenant.companyId ?? "", email: user.email ?? "" };
  const key = JSON.stringify([identity, companyId, user.loginInstance]);
  try {
    if (companyId) {
      if (!(await getTenantModuleGate(ctx)).isEnabled("USERS_PERMISSIONS")) return null;
      const inbox = await getWhatsAppLinkAdministration(companyId, ctx);
      return <WhatsAppLinkInbox key={key} identity={identity} companyId={companyId} data={inbox} />;
    }
    return <MyWhatsAppLinks key={key} identity={identity} data={await getMyWhatsAppLinks(ctx)} />;
  } catch (error) {
    if (error instanceof ServiceError && error.code === "FORBIDDEN") return null;
    return <p role="alert" className="text-sm">No se pudieron consultar las vinculaciones de WhatsApp. Volvé a intentar.</p>;
  }
}
