import type { ProjectStatus, ProjectType } from "@bloqer/database";
import type { ProjectListItem } from "@bloqer/services";

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  DRAFT: "Borrador",
  ACTIVE: "Activo",
  ON_HOLD: "En pausa",
  COMPLETED: "Completado",
  CANCELLED: "Cancelado",
};

export const PROJECT_TYPE_LABELS: Record<ProjectType, string> = {
  PUBLIC: "Público",
  PRIVATE: "Privado",
};

export const PROJECT_LIST_SORT_ACCESSORS = {
  code: (p: ProjectListItem) => p.code,
  name: (p: ProjectListItem) => p.name,
  client: (p: ProjectListItem) => p.client.fantasyName ?? p.client.legalName,
  type: (p: ProjectListItem) => PROJECT_TYPE_LABELS[p.type],
  status: (p: ProjectListItem) => PROJECT_STATUS_LABELS[p.status],
};
