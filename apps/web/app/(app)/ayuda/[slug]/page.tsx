import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getProjectShellInfo, ServiceError } from "@bloqer/services";
import { LAST_PROJECT_COOKIE, isProjectIdValue } from "@/lib/last-project-cookie";
import { buildTenantServiceContext } from "@/lib/tenant-service-context";
import { PageShell } from "@/components/layout/page-shell";
import { getHelpArticle } from "@/features/help/lib/catalog";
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

  let projectId: string | null = null;
  if (article.hrefs.some((link) => link.kind === "project")) {
    const last = (await cookies()).get(LAST_PROJECT_COOKIE)?.value;
    if (isProjectIdValue(last)) {
      try {
        projectId = (await getProjectShellInfo(last, ctx)).id;
      } catch (error) {
        if (!(error instanceof ServiceError && (error.code === "NOT_FOUND" || error.code === "FORBIDDEN"))) throw error;
      }
    }
  }
  const showInvoiceDemo = article.slug === "factura-desde-oc" && isMultiOrderInvoiceDemoEnabled();
  return (
    <PageShell variant="default">
      <HelpArticleView projectId={projectId} article={showInvoiceDemo ? {
        ...article,
        hrefs: [...article.hrefs, { kind: "company", path: "/ayuda/demo-factura-dos-ordenes", label: "Probar una factura para dos órdenes" }],
      } : article} />
    </PageShell>
  );
}
