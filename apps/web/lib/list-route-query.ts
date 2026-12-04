export type ListRouteParams = Record<string, string | string[] | undefined>;

/** Next delivers repeated query parameters as arrays. The controls display their first value. */
export function readListRouteQuery(input: ListRouteParams, pageSize: number) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) {
    if (Array.isArray(value)) value.forEach((item) => params.append(key, item));
    else if (value !== undefined) params.set(key, value);
  }
  const rawPage = Number(params.get("page"));
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 && Number.isSafeInteger((rawPage - 1) * pageSize) ? rawPage : 1;
  const search = params.get("search")?.slice(0, 200);
  return { params, page, search };
}

/** A saved page can fall outside today's results after filters, assignments or records change. */
export function canonicalListHref(path: string, query: ReturnType<typeof readListRouteQuery>, pageSize: number, total: number) {
  const lastPage = Math.max(1, Math.ceil(total / pageSize));
  const rawSearch = query.params.get("search");
  if (query.page <= lastPage && (rawSearch === null || rawSearch === query.search)) return null;
  const params = new URLSearchParams(query.params);
  if (query.search !== undefined && rawSearch !== query.search) params.set("search", query.search);
  if (query.page > lastPage) {
    if (lastPage === 1) params.delete("page");
    else params.set("page", String(lastPage));
  }
  const suffix = params.toString();
  return suffix ? `${path}?${suffix}` : path;
}
