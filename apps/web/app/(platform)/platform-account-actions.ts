"use server";

import { requestPlatformAccountAccess, ServiceError } from "@bloqer/services";
import { getSession } from "@/lib/auth";

type Result = { message?: string; error?: string; reauthenticate?: boolean };

export async function requestAccountAccessAction(
  target: { tenantId: string; membershipId: string; userId: string; email: string; operatorId: string },
  _previous: Result,
  form: FormData,
): Promise<Result> {
  const user = (await getSession())?.user;
  if (!user?.id || user.id !== target.operatorId) {
    return { error: "La sesión cambió. Actualizá la página para continuar." };
  }
  try {
    return await requestPlatformAccountAccess({
      ...target, operation: form.get("operation"), newEmail: form.get("newEmail"),
    }, {
      actorUserId: user.id, loginInstance: user.loginInstance, verifiedLoginAt: user.verifiedLoginAt,
    });
  } catch (error) {
    if (error instanceof ServiceError) {
      return { error: error.message, reauthenticate: error.code === "UNAUTHORIZED" };
    }
    return { error: "No se pudo comprobar el envío. Actualizá la página antes de reintentar." };
  }
}
