"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { RoleBadge } from "./role-badge";
import { ContactStatusBadge } from "./contact-status-badge";
import { activeContactRoles, type ContactWithRoles } from "@/features/directory/types";

interface ContactCardsProps {
  contacts: ContactWithRoles[];
  canEdit?: boolean;
}

export function ContactCards({ contacts, canEdit = false }: ContactCardsProps) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
      {contacts.map((contact) => {
        const roles = activeContactRoles(contact.roles);
        return (
        <div
          key={contact.id}
          className="flex flex-col rounded-lg border bg-card p-4 shadow-sm transition-shadow hover:shadow-md"
        >
        <Link href={`/directorio/${contact.id}`} className="flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="truncate font-semibold" title={contact.legalName}>
                {contact.legalName}
              </h3>
              {contact.fantasyName ? (
                <p className="truncate text-sm text-muted-foreground" title={contact.fantasyName}>
                  {contact.fantasyName}
                </p>
              ) : null}
            </div>
            <span className="shrink-0">
              <ContactStatusBadge status={contact.status} />
            </span>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">{contact.taxId ?? "—"}</p>
          {contact.email ? (
            <p className="mt-1 truncate text-sm text-muted-foreground">{contact.email}</p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-1">
            {roles.map((r) => (
              <RoleBadge key={r.id} role={r.role} />
            ))}
            {roles.length === 0 ? (
              <span className="text-xs text-muted-foreground">Sin roles</span>
            ) : null}
          </div>
        </Link>
        {canEdit && <Button variant="ghost" size="sm" asChild className="mt-2 self-start">
          <Link href={`/directorio/${contact.id}/editar`} aria-label={`Editar ${contact.legalName}`}>Editar</Link>
        </Button>}
        </div>
        );
      })}
    </div>
  );
}
