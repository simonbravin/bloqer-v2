"use client";

import { useEffect, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { PayablesFieldBoardResult, PayablesFieldFilterId } from "@bloqer/services/payables-field";
import { PayablesFieldView } from "./payables-field-view";

export function PayablesFieldExperience({
  board,
  hrefPrefix,
  queryMs,
}: {
  board: PayablesFieldBoardResult;
  hrefPrefix: string;
  queryMs?: number;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const params = useSearchParams();
  const [search, setSearch] = useState(board.search);
  const [pending, startTransition] = useTransition();
  const editing = search.trim() !== board.search;

  function navigate(filter: PayablesFieldFilterId, page = 1) {
    const next = new URLSearchParams(params);
    next.set("field", filter);
    if (search.trim()) next.set("search", search.trim());
    else next.delete("search");
    if (page > 1) next.set("fieldPage", String(page));
    else next.delete("fieldPage");
    startTransition(() => router.replace(`${pathname}?${next}`, { scroll: page !== board.page }));
  }

  useEffect(() => {
    if (!editing || pending) return;
    const timeout = window.setTimeout(() => navigate(board.filter), 300);
    return () => window.clearTimeout(timeout);
  });

  return (
    <PayablesFieldView
      board={board}
      hrefPrefix={hrefPrefix}
      searchQuery={search}
      busy={pending || editing}
      onSearchQueryChange={setSearch}
      onFilterChange={navigate}
      onPageChange={page => navigate(board.filter, page)}
      queryMs={queryMs}
    />
  );
}
