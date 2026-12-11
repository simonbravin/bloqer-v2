"use client";

import Link from "next/link";
import { ArrowLeft, ExternalLink } from "lucide-react";
import type { HelpArticle } from "@/features/help/lib/types";
import { HELP_MODULE_LABELS, getHelpArticle } from "@/features/help/lib/catalog";
import { resolveHelpHref } from "@/features/help/lib/search";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ImageLightbox } from "@/components/ui/image-lightbox";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

function renderHelpText(text: string) {
  return text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g).map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return <code key={index} className="break-all rounded bg-muted px-1">{part.slice(1, -1)}</code>;
    }
    return part;
  });
}

export function HelpArticleView({ article, project, canViewProjects }: {
  article: HelpArticle;
  project: { id: string; code: string; name: string } | null;
  canViewProjects: boolean;
}) {
  const hasProjectLinks = article.hrefs.some((link) => link.kind === "project");
  const needsProject = !project && hasProjectLinks;
  const visibleLinks = article.hrefs.filter((link) => link.kind === "company" || project);
  const related = article.relatedSlugs
    .map((slug) => getHelpArticle(slug))
    .filter((a): a is HelpArticle => a != null);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <Button variant="ghost" size="sm" asChild className="-ml-2 mb-2">
          <Link href="/ayuda">
            <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden />
            Volver a Ayuda
          </Link>
        </Button>
        <div className="flex flex-wrap gap-1.5">
          {article.modules.map((m) => (
            <Badge key={m} variant="secondary">
              {HELP_MODULE_LABELS[m]}
            </Badge>
          ))}
        </div>
        <h1 className="mt-3 text-2xl font-bold tracking-tight">{article.title}</h1>
        <p className="mt-2 text-muted-foreground">{article.summary}</p>
      </div>

      {article.figure ? (
        <figure className="rounded-lg border bg-muted/30">
          <ImageLightbox
            src={article.figure.src}
            alt={article.figure.alt}
            caption={article.figure.caption}
            imgClassName="rounded-t-lg"
          />
          {article.figure.caption ? (
            <figcaption className="border-t px-3 py-2 text-xs text-muted-foreground">
              {article.figure.caption}
            </figcaption>
          ) : null}
        </figure>
      ) : null}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Dónde</CardTitle>
          <CardDescription>{article.where.menu}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {article.typicalRoles.length > 0 ? (
            <p className="text-sm">
              <span className="font-medium">Quién suele hacerlo: </span>
              {article.typicalRoles.join(" · ")}
            </p>
          ) : null}
          {article.permissionHint ? (
            <p className="text-sm text-muted-foreground">{article.permissionHint}</p>
          ) : null}
          {project && hasProjectLinks && (
            <p className="break-words text-sm">Obra de los enlaces: <strong>{project.code} · {project.name}</strong></p>
          )}
          {(visibleLinks.length > 0 || (needsProject && canViewProjects)) && <div className="flex flex-wrap gap-2 pt-1">
            {visibleLinks.map((href, i) => {
              const resolved = resolveHelpHref(href, project?.id ?? null);
              const key = href.kind === "company" ? href.path : href.suffix;
              return (
                <Button key={key} asChild size="sm" variant={i === 0 ? "default" : "outline"}>
                  <Link href={resolved.href}>
                    {resolved.label}
                    <ExternalLink className="ml-1.5 h-3.5 w-3.5 opacity-70" aria-hidden />
                  </Link>
                </Button>
              );
            })}
            {needsProject && canViewProjects && !visibleLinks.some((link) => link.kind === "company" && link.path === "/proyectos") && (
              <Button asChild size="sm" variant="outline"><Link href="/proyectos">Elegí una obra</Link></Button>
            )}
          </div>}
          {needsProject ? (
            <p className="text-xs text-muted-foreground">
              {canViewProjects
                ? "Elegí una obra en Proyectos y seguí el menú indicado."
                : "Abrí la ayuda después de entrar a una obra a la que tengas acceso."}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">{article.stepsTitle ?? "Pasos"}</CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed">
            {article.steps.map((step, i) => (
              <li key={i}>{renderHelpText(step)}</li>
            ))}
          </ol>
        </CardContent>
      </Card>

      {article.effects && article.effects.length > 0 ? (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Qué pasa en el sistema</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="list-disc space-y-1.5 pl-5 text-sm">
              {article.effects.map((e, i) => (
                <li key={i}>{renderHelpText(e)}</li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      {article.pitfalls && article.pitfalls.length > 0 ? (
        <Card className="border-amber-500/30">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Evitar</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="list-disc space-y-1.5 pl-5 text-sm">
              {article.pitfalls.map((p, i) => (
                <li key={i}>{renderHelpText(p)}</li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      {related.length > 0 ? (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Relacionados</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2">
              {related.map((r) => (
                <li key={r.slug}>
                  <Link
                    href={`/ayuda/${r.slug}`}
                    className="text-sm font-medium text-primary underline-offset-4 hover:underline"
                  >
                    {r.title}
                  </Link>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      <p className="text-xs text-muted-foreground">Guía operativa {article.guideRef}</p>
    </div>
  );
}
