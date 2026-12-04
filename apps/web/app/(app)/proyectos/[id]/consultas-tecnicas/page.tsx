import { Plus } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getProjectRfiWorkspace } from "@bloqer/services";
import { PageShell } from "@/components/layout/page-shell";
import { ProjectPageHeader } from "@/components/layout/project-page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ListEmptyState } from "@/components/ui/list-empty-state";
import { RfiResponseDays } from "@/features/rfis/components/rfi-response-days";
import { handleRfiPageError, rfiContext, rfiStatusLabels } from "@/features/rfis/lib/rfi-view";
import { formatDbDate } from "@/lib/format";
import { isProjectIdSegment } from "@/lib/project-route";
import { saveRfiDaysAction } from "./actions";

const views = [{ key: "todas", label: "Todas" }, { key: "entrada", label: "Entrada" }, { key: "salida", label: "Salida" },
  { key: "agenda", label: "Agenda de vencimientos" }] as const;
type Row = Awaited<ReturnType<typeof getProjectRfiWorkspace>>["rows"][number];

function InquiryList({ rows, base }: { rows: Row[]; base: string }) {
  return <ul className="divide-y rounded-xl border bg-card">{rows.map(row => (
    <li key={row.id} className="flex flex-wrap justify-between gap-x-5 gap-y-1 px-4 py-3 sm:px-6">
      <div className="min-w-0 flex-1 basis-56">
        <Link href={`${base}/${row.id}`} className="inline-flex min-h-11 max-w-full items-center font-medium text-primary underline-offset-4 hover:underline">
          <span className="break-words">{row.subject}</span></Link>
        <p className="break-words text-sm text-muted-foreground">De {row.raisedByName} para {row.raisedToName}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 self-start pt-2 text-sm">
        {row.dueDate && <time dateTime={row.dueDate} className="text-muted-foreground">Vence {formatDbDate(row.dueDate)}</time>}
        <Badge variant="secondary">{rfiStatusLabels[row.status]}</Badge>
        {row.isOverdue && <Badge variant="destructive">Vencida</Badge>}
      </div>
    </li>
  ))}</ul>;
}

export default async function ProjectRfisPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ vista?: string }>;
}) {
  const { id } = await params;
  if (!isProjectIdSegment(id)) notFound();
  const ctx = await rfiContext();
  const { rows, responseDays, canConfigure, canCreate } = await getProjectRfiWorkspace(id, ctx).catch(handleRfiPageError);
  const { vista } = await searchParams;
  const view = views.find(item => item.key === vista)?.key ?? "todas";
  const base = `/proyectos/${id}/consultas-tecnicas`;
  const visible = rows.filter(row => view === "entrada" ? row.raisedToUserId === ctx.actorUserId :
    view === "salida" ? row.raisedByUserId === ctx.actorUserId : true);
  const agenda = new Map<string, Row[]>();
  if (view === "agenda") {
    for (const row of rows) {
      if (row.status !== "SUBMITTED" || !row.dueDate) continue;
      const group = agenda.get(row.dueDate) ?? [];
      group.push(row);
      agenda.set(row.dueDate, group);
    }
  }
  return <PageShell>
    <ProjectPageHeader title="Consultas técnicas" actions={canCreate && <Button asChild className="min-h-11">
      <Link href={`${base}/nueva`}><Plus aria-hidden />Nueva consulta</Link></Button>} />
    {canConfigure ? <RfiResponseDays days={responseDays} saveAction={saveRfiDaysAction.bind(null, id)} /> :
      <p className="text-sm text-muted-foreground">{responseDays === null ? "El jefe de obra debe configurar el plazo antes de enviar una consulta." :
        `Plazo de respuesta de la obra · ${responseDays} ${responseDays === 1 ? "día corrido" : "días corridos"}`}</p>}
    <nav aria-label="Bandejas de consultas técnicas" className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
      {views.map(item => <Button asChild key={item.key} className="h-auto min-h-11 whitespace-normal px-2 text-center leading-snug sm:px-4" variant={view === item.key ? "default" : "ghost"}>
        <Link href={item.key === "todas" ? base : `${base}?vista=${item.key}`} aria-current={view === item.key ? "page" : undefined}>{item.label}</Link>
      </Button>)}
    </nav>
    {view === "agenda" ? (agenda.size > 0 ? [...agenda.keys()].sort().map(date => (
      <section key={date} className="space-y-2" aria-label={formatDbDate(date)}>
        <h2 className="text-lg font-semibold"><time dateTime={date}>{formatDbDate(date)}</time></h2>
        <InquiryList rows={agenda.get(date)!} base={base} />
      </section>
    )) : <ListEmptyState title="No hay consultas pendientes con vencimiento." />) :
      visible.length ? <InquiryList rows={visible} base={base} /> : <ListEmptyState title={view === "todas" ?
        "Todavía no hay consultas técnicas en esta obra." : "No hay consultas en esta bandeja."} />}
  </PageShell>;
}
