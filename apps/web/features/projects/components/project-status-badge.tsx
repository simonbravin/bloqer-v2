import type { ProjectStatus } from "@bloqer/database";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { PROJECT_STATUS_LABELS } from "../lib/project-list-labels";

const VARIANTS: Record<ProjectStatus, BadgeProps["variant"]> = {
  DRAFT: "secondary",
  ACTIVE: "default",
  ON_HOLD: "outline",
  COMPLETED: "secondary",
  CANCELLED: "destructive",
};

export function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  return <Badge variant={VARIANTS[status]}>{PROJECT_STATUS_LABELS[status]}</Badge>;
}
