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

const STATUSES = [
  { value: "DRAFT",     label: "Borrador" },
  { value: "ACTIVE",    label: "Activo" },
  { value: "ON_HOLD",   label: "En pausa" },
  { value: "COMPLETED", label: "Completado" },
  { value: "CANCELLED", label: "Cancelado" },
];

export function ProjectFilters({ children, ...pagination }: PropsWithChildren<PaginationData>) {
  const { params, searchText, changeSearch, changeFilter, changeView, changePage } = useListFilters("push");
  const status = params.get("status");

  const toolbar = (
    <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex w-full min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <Input
          aria-label="Buscar proyectos por nombre o código"
          placeholder="Buscar por nombre o código..."
          value={searchText}
          maxLength={200}
          onChange={(e) => changeSearch(e.target.value)}
          className="h-11 w-full min-w-0 sm:w-64 sm:[@media_(pointer:fine)]:h-9"
        />
        <Select
          value={STATUSES.find((item) => item.value === status)?.value ?? "all"}
          onValueChange={(v) => changeFilter("status", v === "all" ? "" : v)}
        >
          <SelectTrigger aria-label="Filtrar proyectos por estado" className="h-11 w-full sm:w-40 sm:[@media_(pointer:fine)]:h-9">
            <SelectValue placeholder="Estado" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos</SelectItem>
            {STATUSES.map((s) => (
              <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <ListViewToggle defaultView="cards" onViewParamChange={changeView} className="shrink-0" />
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
