import { isStorageConfigured } from "@bloqer/config";
import { listEntityDocuments, type ServiceContext } from "@bloqer/services";
import { EntityDocumentsPanel } from "@/features/documents/components/entity-documents-panel";

type Props = { projectId: string; rfiId: string; ctx: ServiceContext; canUpload: boolean };

export async function RfiAttachments({ projectId, rfiId, ctx, canUpload }: Props) {
  const docs = await listEntityDocuments("RFI", rfiId, ctx, { projectId });
  return <EntityDocumentsPanel scope={{ kind: "project", projectId }} linkedEntity={{ type: "RFI", id: rfiId }}
    docs={docs} storageConfigured={isStorageConfigured()} canEdit={canUpload} />;
}
