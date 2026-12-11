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
import { PROJECT_STATUS_LABELS } from "../lib/project-list-labels";

const STATUSES = Object.entries(PROJECT_STATUS_LABELS);

export function ProjectFilters({ children, ...pagination }: PropsWithChildren<PaginationData>) {
  const { params, searchText, changeSearch, changeFilter, changeView, changePage } = useListFilters("push");
  const status = params.get("status");

  const toolbar = (
    <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex w-full min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
        <Input
          aria-label="Buscar proyectos por nombre, código o ciudad"
          placeholder="Nombre, código o ciudad"
          value={searchText}
          maxLength={200}
          onChange={(e) => changeSearch(e.target.value)}
          className="h-11 w-full min-w-0 sm:w-64 sm:[@media_(pointer:fine)]:h-9"
        />
        <Select
          value={status && Object.hasOwn(PROJECT_STATUS_LABELS, status) ? status : "all"}
          onValueChange={(v) => changeFilter("status", v === "all" ? "" : v)}
        >
          <SelectTrigger aria-label="Filtrar proyectos por estado" className="h-11 w-full sm:w-40 sm:[@media_(pointer:fine)]:h-9">
            <SelectValue placeholder="Estado" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos</SelectItem>
            {STATUSES.map(([value, label]) => (
              <SelectItem key={value} value={value}>{label}</SelectItem>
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
