export type FieldPendingObraCta = {
  href: string;
  label: string;
};

/** Empty-state CTA when the pending inbox has no items. Never pretends there is a single obra. */
export function fieldPendingEmptyObraCta(opts: {
  canViewProjects: boolean;
  projectId: string | undefined;
  projects: Array<{ id: string; code: string }>;
  lastProjectId: string | null | undefined;
}): FieldPendingObraCta | null {
  const { canViewProjects, projectId, projects, lastProjectId } = opts;
  if (!canViewProjects) return null;
  if (projectId) {
    const project = projects.find((row) => row.id === projectId);
    return {
      href: `/proyectos/${projectId}`,
      label: project ? `Volver a ${project.code}` : "Volver a la obra",
    };
  }
  if (projects.length === 1) {
    const project = projects[0]!;
    return { href: `/proyectos/${project.id}`, label: `Volver a ${project.code}` };
  }
  const project = projects.find((row) => row.id === lastProjectId);
  if (project) {
    return { href: `/proyectos/${project.id}`, label: `Ir a ${project.code}` };
  }
  return { href: "/proyectos", label: "Ver proyectos" };
}
