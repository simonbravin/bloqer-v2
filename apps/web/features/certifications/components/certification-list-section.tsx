"use client";

import { ListEmptyState } from "@/components/ui/list-empty-state";
import { useListViewMode } from "@/components/ui/list-view-toggle";
import type { CertificationListItem } from "./certification-list";
import { CertificationCards } from "./certification-cards";
import { CertificationTable } from "./certification-table";

export function CertificationListSection({
  certifications,
  projectId,
  emptyDescription,
}: {
  certifications: CertificationListItem[];
  projectId: string;
  emptyDescription?: string;
}) {
  const view = useListViewMode();
  if (!certifications.length) {
    return (
      <ListEmptyState
        title="Todavía no hay certificaciones"
        description={emptyDescription}
        className="px-4 py-8 sm:px-10 [&>p]:mx-auto [&>p]:max-w-prose"
      />
    );
  }
  if (view === "cards") {
    return <CertificationCards certifications={certifications} projectId={projectId} />;
  }
  return <CertificationTable certifications={certifications} projectId={projectId} />;
}
