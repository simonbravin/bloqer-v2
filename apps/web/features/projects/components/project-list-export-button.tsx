"use client";

import type { ProjectListItem } from "@bloqer/services";
import { ExportCsvButton } from "@/components/ui/export-csv-button";
import { PROJECT_STATUS_LABELS, PROJECT_TYPE_LABELS } from "../lib/project-list-labels";

export function ProjectListExportButton({ projects }: { projects: ProjectListItem[] }) {
  const rows = projects.map((p) => [
    p.code ?? "",
    p.name,
    p.client.fantasyName ?? p.client.legalName,
    PROJECT_TYPE_LABELS[p.type],
    PROJECT_STATUS_LABELS[p.status],
  ]);

  return (
    <ExportCsvButton
      label="Exportar página CSV"
      filename="proyectos.csv"
      headers={["Código", "Nombre", "Cliente", "Tipo", "Estado"]}
      rows={rows}
    />
  );
}
