"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import type { ProjectShellInfo } from "@bloqer/services";
import { extractProjectIdFromPath } from "@/lib/shell-breadcrumb";

type ProjectShellState =
  | { status: "idle" }
  | { status: "loading"; projectId: string }
  | { status: "error"; projectId: string; message: string }
  | { status: "ok"; projectId: string; shell: ProjectShellInfo };

type ProjectShellContextValue = {
  state: ProjectShellState;
};

const ProjectShellContext = createContext<ProjectShellContextValue>({
  state: { status: "idle" },
});

/** Only share pending work. A project may have changed in another tab since the last visit. */
const inflight = new Map<string, Promise<ProjectShellInfo>>();
const LOAD_ERROR = "No se pudo cargar la obra. Actualizá la página.";

let cacheVersion = 0;
const cacheVersionListeners = new Set<() => void>();

function notifyCacheVersionChange() {
  cacheVersion += 1;
  cacheVersionListeners.forEach((listener) => listener());
}

function subscribeCacheVersion(onStoreChange: () => void) {
  cacheVersionListeners.add(onStoreChange);
  return () => cacheVersionListeners.delete(onStoreChange);
}

function getCacheVersionSnapshot() {
  return cacheVersion;
}

async function loadProjectShell(projectId: string): Promise<ProjectShellInfo> {
  const res = await fetch(`/api/projects/${projectId}/shell`, {
    credentials: "same-origin",
    cache: "no-store",
  }).catch(() => null);
  if (!res) throw new Error(LOAD_ERROR);
  if (res.status === 401 || (res.redirected && new URL(res.url).pathname === "/login")) {
    throw new Error("Volvé a iniciar sesión para ver la obra.");
  }
  if (res.status === 403) throw new Error("No tenés acceso a esta obra.");
  if (res.status === 404) throw new Error("No se encontró la obra.");
  if (!res.ok) throw new Error(LOAD_ERROR);
  const shell = await res.json().catch(() => null) as ProjectShellInfo | null;
  if (!shell || typeof shell.id !== "string" || shell.id.toLowerCase() !== projectId.toLowerCase() ||
      typeof shell.name !== "string" || typeof shell.code !== "string" || typeof shell.status !== "string") {
    throw new Error(LOAD_ERROR);
  }
  return shell;
}

function fetchProjectShell(projectId: string): Promise<ProjectShellInfo> {
  const current = inflight.get(projectId);
  if (current) return current;
  const pending = loadProjectShell(projectId).finally(() => {
    if (inflight.get(projectId) === pending) inflight.delete(projectId);
  });
  inflight.set(projectId, pending);
  return pending;
}

export function ProjectShellProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const projectId = useMemo(() => extractProjectIdFromPath(pathname), [pathname]);
  const cacheVersion = useSyncExternalStore(
    subscribeCacheVersion,
    getCacheVersionSnapshot,
    getCacheVersionSnapshot,
  );
  const [state, setState] = useState<ProjectShellState>({ status: "idle" });

  useEffect(() => {
    if (!projectId) {
      setState({ status: "idle" });
      return;
    }

    let cancelled = false;
    setState({ status: "loading", projectId });

    void fetchProjectShell(projectId)
      .then((shell) => {
        if (cancelled) return;
        setState({ status: "ok", projectId, shell });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setState({
          status: "error",
          projectId,
          message: err instanceof Error ? err.message : LOAD_ERROR,
        });
      });
    return () => { cancelled = true; };
  }, [projectId, cacheVersion]);

  const value = useMemo(() => ({ state }), [state]);
  return <ProjectShellContext.Provider value={value}>{children}</ProjectShellContext.Provider>;
}

export function useProjectShell(): ProjectShellContextValue {
  return useContext(ProjectShellContext);
}

export function useProjectShellName(): string | null {
  const pathname = usePathname();
  const activeProjectId = useMemo(() => extractProjectIdFromPath(pathname), [pathname]);
  const { state } = useProjectShell();

  if (!activeProjectId) return null;
  if (state.status === "ok" && state.projectId === activeProjectId) return state.shell.name;
  return null;
}

/** Detach stale requests and refresh the mounted project after a mutation. */
export function invalidateProjectShellCache(projectId?: string) {
  if (projectId) inflight.delete(projectId);
  else inflight.clear();
  notifyCacheVersionChange();
}
