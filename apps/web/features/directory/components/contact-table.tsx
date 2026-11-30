"use client";

import Link from "next/link";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  tableNameStackCellClass,
} from "@/components/ui/table";
import { SortableTableHead } from "@/components/ui/sortable-table-head";
import { TableScroll } from "@/components/ui/table-scroll";
import { useClientTableSort } from "@/hooks/use-client-table-sort";
import { RoleBadge } from "./role-badge";
import { ContactStatusBadge } from "./contact-status-badge";
import { activeContactRoles, type ContactWithRoles } from "@/features/directory/types";

interface ContactTableProps {
  contacts: ContactWithRoles[];
  canEdit?: boolean;
}

export function ContactTable({ contacts, canEdit = false }: ContactTableProps) {
  const accessors = useMemo(
    () => ({
      name: (c: ContactWithRoles) => c.legalName,
      taxId: (c: ContactWithRoles) => c.taxId ?? "",
      email: (c: ContactWithRoles) => c.email ?? "",
      status: (c: ContactWithRoles) => c.status,
    }),
    [],
  );

  const { sorted, sortKey, sortDir, toggleSort } = useClientTableSort(contacts, accessors, "name");

  return (
    <TableScroll>
      <Table className="min-w-[56rem]">
        <TableHeader>
          <TableRow>
            <SortableTableHead label="Nombre" sortKey="name" activeKey={sortKey} sortDir={sortDir} onSort={toggleSort} />
            <SortableTableHead label="CUIT / ID Fiscal" sortKey="taxId" activeKey={sortKey} sortDir={sortDir} onSort={toggleSort} />
            <TableHead>Roles</TableHead>
            <SortableTableHead label="Email" sortKey="email" activeKey={sortKey} sortDir={sortDir} onSort={toggleSort} />
            <SortableTableHead label="Estado" sortKey="status" activeKey={sortKey} sortDir={sortDir} onSort={toggleSort} />
            <TableHead className={canEdit ? "w-36" : "w-20"} />
          </TableRow>
        </TableHeader>
        <TableBody>
        {sorted.map((contact) => {
          const roles = activeContactRoles(contact.roles);
          return (
            <TableRow key={contact.id}>
              <TableCell className={tableNameStackCellClass}>
                <Link href={`/directorio/${contact.id}`} aria-label={`Abrir ${contact.legalName}`} className="block truncate font-medium hover:underline" title={contact.legalName}>
                  {contact.legalName}
                </Link>
                {contact.fantasyName && (
                  <div className="truncate text-xs text-muted-foreground" title={contact.fantasyName}>
                    {contact.fantasyName}
                  </div>
                )}
              </TableCell>
              <TableCell className="text-sm text-muted-foreground">
                {contact.taxId ?? "—"}
              </TableCell>
              <TableCell className="whitespace-normal">
                <div className="flex flex-wrap gap-1">
                  {roles.map((r) => (
                    <RoleBadge key={r.id} role={r.role} />
                  ))}
                  {roles.length === 0 && (
                    <span className="text-xs text-muted-foreground">Sin roles</span>
                  )}
                </div>
              </TableCell>
              <TableCell
                className="max-w-[12rem] truncate text-sm text-muted-foreground"
                title={contact.email ?? undefined}
              >
                {contact.email ?? "—"}
              </TableCell>
              <TableCell>
                <ContactStatusBadge status={contact.status} />
              </TableCell>
              <TableCell>
                <div className="flex items-center gap-1">
                  <Button variant="ghost" size="sm" asChild>
                    <Link href={`/directorio/${contact.id}`}>Ver</Link>
                  </Button>
                  {canEdit && <Button variant="ghost" size="sm" asChild>
                    <Link href={`/directorio/${contact.id}/editar`} aria-label={`Editar ${contact.legalName}`}>Editar</Link>
                  </Button>}
                </div>
              </TableCell>
            </TableRow>
          );
        })}
        </TableBody>
      </Table>
    </TableScroll>
  );
}
