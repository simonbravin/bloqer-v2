import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { getCurrentUser } from "@/lib/auth";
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
  const current = await getCurrentUser();
  if (!current?.tenantCtx) redirect("/login");

  const { slug } = await params;
  const article = getHelpArticle(slug);
  if (!article) notFound();

  const showInvoiceDemo = article.slug === "factura-desde-oc" && isMultiOrderInvoiceDemoEnabled();
  return (
    <PageShell variant="default">
      <HelpArticleView article={showInvoiceDemo ? {
        ...article,
        hrefs: [...article.hrefs, { kind: "company", path: "/ayuda/demo-factura-dos-ordenes", label: "Probar una factura para dos órdenes" }],
      } : article} />
    </PageShell>
  );
}
