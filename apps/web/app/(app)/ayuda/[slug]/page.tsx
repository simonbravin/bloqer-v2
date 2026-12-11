import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getProjectShellInfo, getTenantModuleGate, ServiceError, type ProjectShellInfo } from "@bloqer/services";
import { LAST_PROJECT_COOKIE, isProjectIdValue } from "@/lib/last-project-cookie";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";
import { PageShell } from "@/components/layout/page-shell";
import { getHelpArticle } from "@/features/help/lib/catalog";
import { getHelpNavigation } from "@/features/help/lib/help-navigation";
import { HelpArticleView } from "@/features/help/components/help-article-view";
import { isMultiOrderInvoiceDemoEnabled } from "../demo-factura-dos-ordenes/demo-environment";

interface PageProps {
  params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const article = getHelpArticle(slug);
  if (!article) return { title: "Ayuda" };
  return {
    title: `${article.title} · Ayuda`,
    description: article.summary,
  };
}

export default async function AyudaArticlePage({ params }: PageProps) {
  const ctx = await buildTenantServiceContext();
  if (!ctx) redirect("/login");

  const { slug } = await params;
  const article = getHelpArticle(slug);
  if (!article) notFound();

  let project: Pick<ProjectShellInfo, "id" | "code" | "name" | "status"> | null = null;
  const gate = await getTenantModuleGate(ctx).catch(() => null);
  if (gate && article.hrefs.some((link) => link.kind === "project")) {
    const last = (await cookies()).get(LAST_PROJECT_COOKIE)?.value;
    if (isProjectIdValue(last)) {
      try {
        const { id, code, name, status } = await getProjectShellInfo(last, ctx);
        project = { id, code, name, status };
      } catch (error) {
        if (!(error instanceof ServiceError && (error.code === "NOT_FOUND" || error.code === "FORBIDDEN"))) throw error;
      }
    }
  }
  const { hrefs, canViewProjects } = gate
    ? getHelpNavigation(article.hrefs, ctx.roles, gate, project?.status)
    : { hrefs: [], canViewProjects: false };
  const showInvoiceDemo = article.slug === "factura-desde-oc" && isMultiOrderInvoiceDemoEnabled();
  if (showInvoiceDemo) hrefs.push({ kind: "company", path: "/ayuda/demo-factura-dos-ordenes", label: "Probar una factura para dos órdenes" });
  return (
    <PageShell variant="default">
      <HelpArticleView article={{ ...article, hrefs }} project={project} canViewProjects={canViewProjects} />
    </PageShell>
  );
}
