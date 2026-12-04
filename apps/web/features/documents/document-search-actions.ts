"use server";

import { ServiceError } from "@bloqer/services";
import { searchProjectDocumentPages, setDocumentSearchIncluded } from "@bloqer/services/document-search";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";

function message(error: unknown) {
  return error instanceof ServiceError ? error.message : "No se pudo consultar la búsqueda documental. Volvé a intentar.";
}

export async function searchDocumentPagesAction(projectId: string, question: string, archived: boolean) {
  const ctx = await buildTenantServiceContext();
  if (!ctx) return { error: "Iniciá sesión para consultar la obra." } as const;
  if (typeof question !== "string" || typeof archived !== "boolean") return { error: "Revisá la consulta." } as const;
  try {
    return { data: await searchProjectDocumentPages(projectId, question, archived, ctx) } as const;
  } catch (err) {
    return { error: message(err) } as const;
  }
}

export async function setDocumentSearchIncludedAction(projectId: string, documentId: string, included: boolean) {
  const ctx = await buildTenantServiceContext();
  if (!ctx) return { error: "Iniciá sesión para administrar el documento." } as const;
  if (typeof included !== "boolean") return { error: "Revisá la selección del documento." } as const;
  try {
    return { pageCount: await setDocumentSearchIncluded(projectId, documentId, included, ctx) } as const;
  } catch (err) {
    return { error: message(err) } as const;
  }
}
