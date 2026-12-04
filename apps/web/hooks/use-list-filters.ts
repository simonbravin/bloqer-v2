"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ListViewMode } from "@/lib/list-view-mode";

function resultCriteria(params: URLSearchParams) {
  const criteria = new URLSearchParams(params);
  criteria.delete("page");
  criteria.delete("view");
  criteria.sort();
  return criteria.toString();
}

/** Keep text, filters and display changes together while App Router commits the URL. */
export function useListFilters(filterMethod: "push" | "replace") {
  const router = useRouter();
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const draft = useRef(new URLSearchParams(query));
  const pending = useRef(new Set<string>());
  const previous = useRef({ pathname, query });
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [draftQuery, setDraftQuery] = useState(query);
  const [searchText, setSearchText] = useState(draft.current.get("search") ?? "");

  useEffect(() => {
    if (previous.current.pathname === pathname && previous.current.query === query) return;
    const ownNavigation = previous.current.pathname === pathname && pending.current.delete(query);
    previous.current = { pathname, query };
    if (ownNavigation) {
      if (query === draft.current.toString()) pending.current.clear();
      return;
    }
    if (timer.current) clearTimeout(timer.current);
    pending.current.clear();
    draft.current = new URLSearchParams(query);
    setDraftQuery(query);
    setSearchText(draft.current.get("search") ?? "");
  }, [pathname, query]);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  function update(key: string, value: string | null, method: "push" | "replace", debounce = false) {
    if (timer.current) clearTimeout(timer.current);
    const params = draft.current;
    if (value) params.set(key, value);
    else params.delete(key);
    if (key !== "view" && key !== "page") params.delete("page");
    const next = params.toString();
    setDraftQuery(next);
    function navigate() {
      pending.current.add(next);
      router[method](next ? `${pathname}?${next}` : pathname);
    }
    if (debounce) timer.current = setTimeout(navigate, 300);
    else navigate();
  }

  return {
    params: new URLSearchParams(draftQuery),
    searchText,
    changeSearch(value: string) {
      setSearchText(value);
      update("search", value.trim(), "replace", true);
    },
    changeFilter(key: string, value: string) { update(key, value, filterMethod); },
    changeView(value: ListViewMode | null) { update("view", value, "replace"); },
    changePage(page: number) {
      // The visible pagination still describes the old result set while criteria are changing.
      const sameResults = resultCriteria(draft.current) === resultCriteria(new URLSearchParams(query));
      update("page", sameResults && page > 1 ? String(page) : null, "push");
    },
  };
}
