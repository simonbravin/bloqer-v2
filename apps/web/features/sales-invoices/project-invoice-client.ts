import { assertContactRoleInTenant, getContactById, getProjectClientContactId, ServiceError, type ServiceContext } from "@bloqer/services";
import { toContactPickerOption } from "@/lib/searchable-options";

/** The project client is available to its invoice form even when the directory is restricted. */
export async function getActiveProjectInvoiceClient(projectId: string, ctx: ServiceContext, canReadDirectory: boolean) {
  const id = await getProjectClientContactId(projectId, ctx);
  try {
    if (canReadDirectory) {
      const contact = await getContactById(id, ctx);
      if (contact.status !== "ACTIVE" || !contact.roles.some((role) => role.role === "CLIENT" && role.status === "ACTIVE")) return null;
      return toContactPickerOption(contact);
    }
    await assertContactRoleInTenant(id, "CLIENT", ctx.tenantId);
    return { id, label: "Cliente de la obra" };
  } catch (error) {
    if (error instanceof ServiceError && (error.code === "NOT_FOUND" || error.code === "CONFLICT")) return null;
    throw error;
  }
}
