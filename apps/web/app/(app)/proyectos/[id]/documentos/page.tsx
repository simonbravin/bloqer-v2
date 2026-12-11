import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { isStorageConfigured } from "@bloqer/config";
import { can } from "@bloqer/domain";
import {
  getProjectShellInfo,
  isTenantModuleEnabled,
  listProjectDocumentFolders,
  listProjectDocuments,
  ServiceError,
} from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { Button } from "@/components/ui/button";
import { ListSectionSkeleton } from "@/components/ui/list-section-skeleton";
import { ListViewToggle } from "@/components/ui/list-view-toggle";
import {
  DocumentFolderTree,
  DocumentListSection,
  DocumentFilters,
  DocumentUploadDialog,
} from "@/features/documents";
import { getCurrentUser } from "@/lib/auth";

type QueryValue = string | string[] | undefined;

function first(value: QueryValue) {
  return Array.isArray(value) ? value[0] : value;
}

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    category?: QueryValue;
    status?: QueryValue;
    search?: QueryValue;
    folderId?: QueryValue;
  }>;
}

const VALID_STATUSES = ["ACTIVE", "ARCHIVED"] as const;
const VALID_CATEGORIES = [
  "CONTRACT",
  "PLAN",
  "PERMIT",
  "TECHNICAL",
  "PHOTO",
  "INVOICE",
  "RECEIPT",
  "CERTIFICATE",
  "REPORT",
  "JOBSITE_EVIDENCE",
  "BUDGET",
  "QUOTE",
  "OTHER",
] as const;

export default async function DocumentosPage({ params, searchParams }: PageProps) {
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { id } = await params;
  const sp = await searchParams;
  const ctx = {
    actorUserId: current.session.user.id!,
    tenantId: current.tenantCtx.tenantId,
    companyId: current.tenantCtx.companyId,
    roles: current.tenantCtx.roles,
  };

  let project;
  try {
    project = await getProjectShellInfo(id, ctx);
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  const status = VALID_STATUSES.find((value) => value === first(sp.status)) ?? "ACTIVE";
  const category = VALID_CATEGORIES.find((value) => value === first(sp.category));
  const requestedFolder = first(sp.folderId);
  const folderId =
    requestedFolder &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestedFolder)
      ? requestedFolder
      : undefined;

  let folders;
  try {
    folders = await listProjectDocumentFolders(id, ctx);
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  const selectedFolder = folderId ? folders.find((f) => f.id === folderId) : undefined;
  if (folderId && !selectedFolder) notFound();

  let docs;
  try {
    docs = await listProjectDocuments(
      id,
      { status, category, search: first(sp.search) || undefined, folderId },
      ctx,
    );
  } catch (err) {
    if (err instanceof ServiceError && (err.code === "NOT_FOUND" || err.code === "FORBIDDEN")) notFound();
    throw err;
  }

  const storageConfigured = isStorageConfigured();
  const canEdit = can(ctx.roles, "EDIT", "PROJECTS") && await isTenantModuleEnabled(ctx, "PROJECTS");
  const canUpload = canEdit && storageConfigured && (project.status === "ACTIVE" || project.status === "DRAFT");
  const folderLabel = selectedFolder?.name ?? "Todos";

  return (
    <PageShell variant="default" className="space-y-6">
      <ProjectPageHeader
        title="Documentos"
        subtitle={`${folderLabel} · ${docs.length} ${docs.length === 1 ? "documento" : "documentos"}`}
        actions={
          <>
            <Button asChild variant="outline" className="min-h-11">
              <a href={`/proyectos/${id}/documentos/buscar`}>Buscar en documentos</a>
            </Button>
            <Button asChild variant="outline" className="min-h-11">
              <a href={`/proyectos/${id}/documentos/indice-entrega`}>Índice de entrega</a>
            </Button>
            <Suspense fallback={null}>
              <ListViewToggle storageKey={`documentos-${id}`} />
            </Suspense>
            {canUpload && (!selectedFolder || selectedFolder.allowsLibraryWrites) ? (
              <DocumentUploadDialog
                projectId={id}
                folderId={selectedFolder?.id}
                storageConfigured={storageConfigured}
                triggerLabel="Agregar documento"
                title="Agregar documento"
                submitLabel="Subir documento"
                showPlusIcon
              />
            ) : null}
          </>
        }
      />

      {!storageConfigured ? (
        <div
          role="note"
          className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:bg-amber-900/10 dark:text-amber-300"
        >
          <p className="font-medium">Almacenamiento de archivos no configurado</p>
          <p className="mt-1">
            No se pueden subir archivos. Conservá el original hasta que se restablezca el almacenamiento.
          </p>
        </div>
      ) : null}

      {selectedFolder && !selectedFolder.allowsLibraryWrites ? (
        <div
          role="note"
          className="rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm text-muted-foreground"
        >
          Esta carpeta se completa sola con adjuntos de{" "}
          <strong className="text-foreground">{selectedFolder.name}</strong>.
          {canUpload && (
            <> Para subir archivos de biblioteca usá <strong>General</strong> o <strong>Planos</strong> y sus subcarpetas.</>
          )}
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(220px,280px)_1fr]">
        <aside className="rounded-lg border bg-card p-3 lg:sticky lg:top-4 lg:self-start">
          <Suspense fallback={<div className="h-40 animate-pulse rounded bg-muted/40" />}>
            <DocumentFolderTree
              projectId={id}
              folders={folders}
              selectedFolderId={selectedFolder?.id ?? null}
              canEdit={canEdit}
            />
          </Suspense>
        </aside>

        <div className="min-w-0 space-y-4">
          <div className="rounded-lg border bg-card p-4">
            <Suspense>
              <DocumentFilters />
            </Suspense>
          </div>

          <Suspense fallback={<ListSectionSkeleton />}>
            <DocumentListSection docs={docs} projectId={id} />
          </Suspense>
        </div>
      </div>
    </PageShell>
  );
}
