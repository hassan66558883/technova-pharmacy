import { useCallback, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

/**
 * L'état d'une liste (page, recherche, filtres) porté par l'URL, pour qu'un
 * rechargement ou un lien partagé retombe sur la même vue.
 */
export function useListQuery(defaults: Record<string, string> = {}) {
  const [params, setParams] = useSearchParams();
  const [search, setSearchState] = useState(params.get("q") ?? "");

  const page = Math.max(1, Number(params.get("page") ?? "1") || 1);
  const pageSize = Math.min(200, Math.max(1, Number(params.get("pageSize") ?? "25") || 25));

  const filters = useMemo(() => {
    const out: Record<string, string> = { ...defaults };
    params.forEach((value, key) => {
      if (!["page", "pageSize", "q"].includes(key)) out[key] = value;
    });
    return out;
  }, [params, defaults]);

  const update = useCallback(
    (patch: Record<string, string | number | null | undefined>, resetPage = true) => {
      setParams((current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(patch)) {
          if (value === null || value === undefined || value === "") next.delete(key);
          else next.set(key, String(value));
        }
        if (resetPage) next.delete("page");
        return next;
      });
    },
    [setParams],
  );

  const setPage = useCallback((next: number) => update({ page: next }, false), [update]);
  const setFilter = useCallback((key: string, value: string | null | undefined) => update({ [key]: value }), [update]);
  const setSearch = useCallback(
    (value: string) => {
      setSearchState(value);
      update({ q: value.trim() || null });
    },
    [update],
  );

  return { page, pageSize, q: params.get("q") ?? "", search, setSearch, filters, setFilter, setPage, update };
}
