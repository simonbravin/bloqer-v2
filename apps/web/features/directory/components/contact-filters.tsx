"use client";

import type { PropsWithChildren } from "react";
import { ListViewToggle } from "@/components/ui/list-view-toggle";
import { Pagination, type PaginationData } from "@/components/ui/pagination";
import { useListFilters } from "@/hooks/use-list-filters";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const ROLE_OPTIONS = [
  { value: "ALL", label: "Todos los roles" },
  { value: "CLIENT", label: "Clientes" },
  { value: "SUPPLIER", label: "Proveedores" },
  { value: "SUBCONTRACTOR", label: "Subcontratistas" },
  { value: "EMPLOYEE", label: "Empleados" },
  { value: "OTHER", label: "Otros" },
];

const STATUS_OPTIONS = [
  { value: "ALL", label: "Todos los estados" },
  { value: "ACTIVE", label: "Activos" },
  { value: "ARCHIVED", label: "Archivados" },
];

export function ContactFilters({ children, ...pagination }: PropsWithChildren<PaginationData>) {
  const { params: displayedParams, searchText, changeSearch, changeFilter, changeView, changePage } = useListFilters("replace");
  const roleParam = displayedParams.get("role") ?? "ALL";
  const roleValue = ROLE_OPTIONS.some((o) => o.value === roleParam) ? roleParam : "ALL";
  const statusParam = displayedParams.get("status");
  const statusValue =
    statusParam == null
      ? "ACTIVE"
      : STATUS_OPTIONS.some((o) => o.value === statusParam)
        ? statusParam
        : "ACTIVE";

  const toolbar = (
    <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex w-full min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <Input
          aria-label="Buscar contactos por nombre o CUIT"
          placeholder="Buscar por nombre, CUIT..."
          value={searchText}
          maxLength={200}
          onChange={(e) => changeSearch(e.target.value)}
          className="h-11 w-full min-w-0 sm:w-64 sm:[@media_(pointer:fine)]:h-9"
        />
        <Select
          value={roleValue}
          onValueChange={(v) => changeFilter("role", v === "ALL" ? "" : v)}
        >
          <SelectTrigger aria-label="Filtrar contactos por rol" className="h-11 w-full sm:w-48 sm:[@media_(pointer:fine)]:h-9">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ROLE_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={statusValue}
          onValueChange={(v) => changeFilter("status", v)}
        >
          <SelectTrigger aria-label="Filtrar contactos por estado" className="h-11 w-full sm:w-44 sm:[@media_(pointer:fine)]:h-9">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUS_OPTIONS.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <legend className="sr-only">Datos de contacto sin cargar</legend>
          <label className="flex min-h-11 items-center gap-2 text-sm sm:[@media_(pointer:fine)]:min-h-9">
            <input type="checkbox" name="missingEmail" checked={displayedParams.get("missingEmail") === "1"}
              onChange={(event) => changeFilter("missingEmail", event.target.checked ? "1" : "")}
              className="h-4 w-4 rounded border-input" />
            Sin email
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm sm:[@media_(pointer:fine)]:min-h-9">
            <input type="checkbox" name="missingPhone" checked={displayedParams.get("missingPhone") === "1"}
              onChange={(event) => changeFilter("missingPhone", event.target.checked ? "1" : "")}
              className="h-4 w-4 rounded border-input" />
            Sin teléfono
          </label>
        </fieldset>
      </div>
      <ListViewToggle onViewParamChange={changeView} className="shrink-0" />
    </div>
  );
  return (
    <>
      {toolbar}
      {children}
      <Pagination {...pagination} onPageChange={changePage} />
    </>
  );
}
