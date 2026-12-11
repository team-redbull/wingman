/**
 * A list page's filters, paging and sort (Approvals, Audit, Clusters), as a
 * reducer and the object a page reads, so both are tested without React;
 * hooks/use-list-state.ts holds them in a page.
 *
 * - **A filter changes**: the list goes back to its first page.
 * - **Clear**: every filter back to its value at the start, and the first
 *   page; the page size and the sort stay.
 * - **A new page size**: the first page.
 * - **Sort**: a new column sorts ascending from the first page; the same
 *   column again flips the direction and keeps the page.
 *
 * Filters a page keeps in the URL (the clusters list's `?site=`, `?mce=` and
 * `?upgrade=`, components/clusters/list/list-url.ts) are not here: the page
 * goes back to its first page itself when one changes (`setPage(1)`), and
 * counts them in its own "has filters" and Clear.
 */

export type SortDir = "asc" | "desc";

export interface ListSort<S extends string> {
  field: S;
  dir: SortDir;
}

/** What a list starts with: its filters (Clear's values), its page size and, when it sorts, its sort. */
export interface ListOptions<F extends object, S extends string = never> {
  filters: F;
  /** Rows per page; 20 when not given. */
  pageSize?: number;
  sort?: ListSort<S>;
}

export interface ListState<F extends object, S extends string = never> {
  /** Each filter's value at the start: what Clear sets back. */
  initial: F;
  filters: F;
  /** 1-based. */
  page: number;
  pageSize: number;
  /** `null` for a list that does not sort. */
  sort: ListSort<S> | null;
}

export type ListAction<F extends object, S extends string = never> =
  | { type: "filter"; key: keyof F; value: F[keyof F] }
  | { type: "clear" }
  | { type: "page"; page: number }
  | { type: "pageSize"; pageSize: number }
  | { type: "sort"; field: S };

const DEFAULT_PAGE_SIZE = 20;

export function initialListState<F extends object, S extends string = never>(options: ListOptions<F, S>): ListState<F, S> {
  return {
    initial: options.filters,
    filters: options.filters,
    page: 1,
    pageSize: options.pageSize ?? DEFAULT_PAGE_SIZE,
    sort: options.sort ?? null,
  };
}

export function listReducer<F extends object, S extends string = never>(state: ListState<F, S>, action: ListAction<F, S>): ListState<F, S> {
  switch (action.type) {
    case "filter":
      return { ...state, filters: { ...state.filters, [action.key]: action.value }, page: 1 };
    case "clear":
      return { ...state, filters: state.initial, page: 1 };
    case "page":
      return { ...state, page: action.page };
    case "pageSize":
      return { ...state, pageSize: action.pageSize, page: 1 };
    case "sort":
      if (state.sort === null) return state;
      if (state.sort.field === action.field) {
        return { ...state, sort: { field: action.field, dir: state.sort.dir === "asc" ? "desc" : "asc" } };
      }
      return { ...state, sort: { field: action.field, dir: "asc" }, page: 1 };
  }
}

/** Some filter is not at its value at the start. */
export function hasActiveFilters<F extends object>(initial: F, filters: F): boolean {
  return (Object.keys(initial) as (keyof F)[]).some((key) => !Object.is(filters[key], initial[key]));
}

/** What a list page reads and sets. */
export interface ListStateApi<F extends object> {
  filters: F;
  /** Sets one filter, and goes back to the first page. */
  setFilter: <K extends keyof F>(key: K, value: F[K]) => void;
  /** Some filter is set. */
  hasActive: boolean;
  /** Every filter back to its value at the start, and the first page. */
  clear: () => void;
  page: number;
  setPage: (page: number) => void;
  pageSize: number;
  /** A new page size, from the first page. */
  setPageSize: (pageSize: number) => void;
  /** The rows of the current page. */
  pageOf: <T>(rows: readonly T[]) => T[];
}

/** A list that sorts: its column and direction too. */
export interface SortedListStateApi<F extends object, S extends string> extends ListStateApi<F> {
  sort: ListSort<S>;
  /** A new column sorts ascending from the first page; the same one flips and keeps the page. */
  toggleSort: (field: S) => void;
}

/** The object a page reads for `state`; each setter dispatches to the reducer. */
export function listApi<F extends object, S extends string = never>(
  state: ListState<F, S>,
  dispatch: (action: ListAction<F, S>) => void
): ListStateApi<F> & { sort: ListSort<S> | null; toggleSort: (field: S) => void } {
  const { filters, page, pageSize } = state;
  return {
    filters,
    setFilter: (key, value) => dispatch({ type: "filter", key, value }),
    hasActive: hasActiveFilters(state.initial, filters),
    clear: () => dispatch({ type: "clear" }),
    page,
    setPage: (next) => dispatch({ type: "page", page: next }),
    pageSize,
    setPageSize: (next) => dispatch({ type: "pageSize", pageSize: next }),
    pageOf: (rows) => rows.slice((page - 1) * pageSize, page * pageSize),
    sort: state.sort,
    toggleSort: (field) => dispatch({ type: "sort", field }),
  };
}

// ── The search filter ─────────────────────────────────────────────────────────

/** A search filter's words, lowercased, or `null` when it is only blanks: the list is not searched. */
export function searchQuery(search: string): string | null {
  return search.trim() ? search.toLowerCase() : null;
}

/** Whether any of `texts` holds `query` (from searchQuery), whatever their case. */
export function holdsQuery(query: string, texts: readonly string[]): boolean {
  return texts.some((text) => text.toLowerCase().includes(query));
}
