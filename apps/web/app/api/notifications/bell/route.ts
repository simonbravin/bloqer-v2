import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { getNotificationBellSnapshot, notificationLeadBody, ServiceError } from "@bloqer/services";

export async function GET(request: Request): Promise<NextResponse> {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) {
    return NextResponse.json({ error: "No autenticado" }, { status: 401 });
  }

  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };
  // Match AppLayout's user, tenant, active company and role set before returning any items.
  // This is a stale-tab check only. Authorization always comes from the current session.
  const expected = request.headers.get("x-bloqer-notification-scope");
  const identity = JSON.stringify([ctx.actorUserId, ctx.tenantId, ctx.companyId, [...ctx.roles].sort()]);
  if (expected !== null && expected !== identity) {
    return NextResponse.json({ error: "Cambió el acceso a las notificaciones." }, {
      status: 409, headers: { "Cache-Control": "no-store" },
    });
  }

  try {
    const snapshot = await getNotificationBellSnapshot(ctx);
    return NextResponse.json(
      {
        unreadCount: snapshot.unreadCount,
        items: snapshot.items.map((n) => {
          const lead = notificationLeadBody(n.body);
          return {
            id: n.id,
            title: n.title,
            body: lead.length > 160 ? `${lead.slice(0, 159).trimEnd()}…` : lead,
            severity: n.severity,
            status: n.status,
            createdAt: n.createdAt,
            actionUrl: n.actionUrl,
            approvalAction: n.approvalAction,
          };
        }),
      },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      },
    );
  } catch (err) {
    if (err instanceof ServiceError) {
      const status = err.code === "FORBIDDEN" ? 403 : err.code === "NOT_FOUND" ? 404 : 500;
      return NextResponse.json({ error: err.message }, { status });
    }
    throw err;
  }
}
