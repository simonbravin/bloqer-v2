import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableScroll } from "@/components/ui/table-scroll";
import { formatDbDate } from "@/lib/format";
import { formatMoneyAmount } from "@/lib/format-money";
import { CertificationStatusBadge } from "./certification-status-badge";
import type { CertificationListItem } from "./certification-list";

export function CertificationTable({
  certifications,
  projectId,
}: {
  certifications: CertificationListItem[];
  projectId: string;
}) {
  return (
    <TableScroll>
      <Table aria-label="Certificaciones de la obra" className="min-w-[720px]">
        <TableHeader>
          <TableRow>
            <TableHead>Certificación</TableHead>
            <TableHead>Período medido</TableHead>
            <TableHead>Emisión</TableHead>
            <TableHead>Estado</TableHead>
            <TableHead className="text-right">Monto</TableHead>
            <TableHead>
              <span className="sr-only">Acciones</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {certifications.map((c) => (
            <TableRow key={c.id}>
              <TableCell>
                <Link
                  href={`/proyectos/${projectId}/certificaciones/${c.id}`}
                  className="font-mono text-sm font-medium text-primary hover:underline"
                >
                  {c.code}
                </Link>
                <p className="mt-0.5 text-xs text-muted-foreground">{c.basisLabel}</p>
              </TableCell>
              <TableCell className="whitespace-nowrap tabular-nums">
                {formatDbDate(c.periodStart)} — {formatDbDate(c.periodEnd)}
              </TableCell>
              <TableCell className="tabular-nums">{formatDbDate(c.issueDate)}</TableCell>
              <TableCell>
                <CertificationStatusBadge status={c.status} />
              </TableCell>
              <TableCell className="whitespace-nowrap text-right font-mono text-sm">
                {formatMoneyAmount(c.totalAmount, c.currency)}
              </TableCell>
              <TableCell>
                <Button variant="ghost" size="sm" className="min-h-11 md:min-h-9" asChild>
                  <Link
                    href={`/proyectos/${projectId}/certificaciones/${c.id}`}
                    aria-label={`Ver ${c.code}`}
                  >
                    Ver
                  </Link>
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableScroll>
  );
}
