import { isStorageConfigured } from "@bloqer/config";
import { listEntityDocuments, type ServiceContext } from "@bloqer/services";
import { EntityDocumentsPanel } from "@/features/documents/components/entity-documents-panel";

type Props = { projectId: string; ctx: ServiceContext; canEdit: boolean; contractId: string; addendumId?: string };
export async function ContractAttachments({ projectId, ctx, canEdit, contractId, addendumId }: Props) {
  const entity = addendumId ? { type: "ADDENDUM" as const, id: addendumId, contractId } : { type: "CONTRACT" as const, id: contractId };
  const docs = await listEntityDocuments(entity.type, entity.id, ctx, { projectId });
  return <EntityDocumentsPanel scope={{ kind: "project", projectId }} docs={docs} linkedEntity={entity}
    canEdit={canEdit} storageConfigured={isStorageConfigured()} />;
}
