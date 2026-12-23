import Link from "next/link";
import { notFound } from "next/navigation";
import { ServiceError } from "@bloqer/services";

import { PageShell } from "@/components/layout/page-shell";

/** Never render data from a failed reservation check, including the raw error. */
export function receiptReadFailure(error: unknown, projectId: string) {
  if (!(error instanceof ServiceError)) throw error;
  if (error.code === "NOT_FOUND" || error.code === "FORBIDDEN") notFound();
  if (error.code !== "CONFLICT") throw error;

  return (
    <PageShell variant="default">
      <section className="mx-auto max-w-xl space-y-3 rounded-xl border bg-card p-4 sm:p-6">
        <h1 className="text-xl font-semibold">Revisá las recepciones</h1>
        <p role="alert" className="text-sm text-muted-foreground">
          No pudimos verificar las cantidades pendientes. Pedile a un administrador que revise
          las recepciones y sus órdenes de compra antes de continuar.
        </p>
        <Link
          className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline"
          href={`/proyectos/${encodeURIComponent(projectId)}/compras`}
        >
          Volver a Compras
        </Link>
      </section>
    </PageShell>
  );
}
