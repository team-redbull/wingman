import { describe, expect, it } from "vitest";
import {
  hasActiveFilters,
  holdsQuery,
  initialListState,
  listApi,
  listReducer,
  searchQuery,
  type ListAction,
  type ListOptions,
  type ListState,
} from "./list-state";

/**
 * useListState without React: the reducer holds the state, and each call of
 * the returned function is a render, the object the page reads.
 */
function render<F extends object, S extends string = never>(options: ListOptions<F, S>) {
  let state: ListState<F, S> = initialListState(options);
  const dispatch = (action: ListAction<F, S>) => {
    state = listReducer(state, action);
  };
  return () => listApi(state, dispatch);
}

const ROWS = Array.from({ length: 45 }, (_, i) => i + 1);
const APPROVALS = { search: "", repo: "all" as "all" | "day1" | "day2" | "specs" };

describe("a list at the start", () => {
  it("is on its first page of 20 rows, with its filters as given, none of them set, and no sort", () => {
    const list = render({ filters: APPROVALS })();
    expect(list.page).toBe(1);
    expect(list.pageSize).toBe(20);
    expect(list.filters).toEqual(APPROVALS);
    expect(list.hasActive).toBe(false);
    expect(list.sort).toBeNull();
  });

  it("takes its page size and sort", () => {
    const list = render({ filters: {}, pageSize: 50, sort: { field: "name", dir: "desc" } })();
    expect(list.pageSize).toBe(50);
    expect(list.sort).toEqual({ field: "name", dir: "desc" });
  });
});

describe("a filter", () => {
  it("is set alone, and the list goes back to its first page", () => {
    const list = render({ filters: APPROVALS });
    list().setPage(3);
    list().setFilter("repo", "day2");
    expect(list().filters).toEqual({ search: "", repo: "day2" });
    expect(list().page).toBe(1);
    expect(list().pageSize).toBe(20);
  });

  it("goes back to the first page even when set to the value it has", () => {
    const list = render({ filters: APPROVALS });
    list().setPage(2);
    list().setFilter("search", "");
    expect(list().page).toBe(1);
  });

  it("is active while it differs from its value at the start, a space included", () => {
    const list = render({ filters: APPROVALS });
    list().setFilter("search", "lynx");
    expect(list().hasActive).toBe(true);
    list().setFilter("search", "");
    expect(list().hasActive).toBe(false);
    list().setFilter("search", " ");
    expect(list().hasActive).toBe(true);
  });

  it("never changes the value the list started with", () => {
    const filters = { ...APPROVALS };
    const list = render({ filters });
    list().setFilter("repo", "specs");
    expect(filters).toEqual(APPROVALS);
    list().clear();
    expect(list().filters).toEqual(APPROVALS);
  });
});

describe("Clear", () => {
  it("sets every filter back and goes to the first page; the page size and the sort stay", () => {
    const list = render({
      filters: { search: "", drift: "all", merkaz: null as string | null },
      sort: { field: "name" as "name" | "site", dir: "asc" },
    });
    list().setFilter("search", "lark");
    list().setFilter("merkaz", "2");
    list().setPageSize(10);
    list().toggleSort("site");
    list().toggleSort("site");
    list().setPage(2);
    list().clear();
    expect(list().filters).toEqual({ search: "", drift: "all", merkaz: null });
    expect(list().hasActive).toBe(false);
    expect(list().page).toBe(1);
    expect(list().pageSize).toBe(10);
    expect(list().sort).toEqual({ field: "site", dir: "desc" });
  });
});

describe("paging", () => {
  it("moves to a page and keeps the rest", () => {
    const list = render({ filters: APPROVALS });
    list().setFilter("search", "x");
    list().setPage(3);
    expect(list().page).toBe(3);
    expect(list().filters.search).toBe("x");
  });

  it("starts a new page size on the first page", () => {
    const list = render({ filters: APPROVALS });
    list().setPage(2);
    list().setPageSize(10);
    expect(list().pageSize).toBe(10);
    expect(list().page).toBe(1);
  });

  it("gives the current page's rows: full, the last one short, none past it", () => {
    const list = render({ filters: APPROVALS });
    expect(list().pageOf(ROWS)).toEqual(ROWS.slice(0, 20));
    list().setPage(3);
    expect(list().pageOf(ROWS)).toEqual([41, 42, 43, 44, 45]);
    list().setPage(4);
    expect(list().pageOf(ROWS)).toEqual([]);
    list().setPageSize(10);
    expect(list().pageOf(ROWS)).toEqual(ROWS.slice(0, 10));
  });
});

describe("sorting", () => {
  type Field = "name" | "site" | "mastertag";
  const sorted = () => render<object, Field>({ filters: {}, sort: { field: "name", dir: "asc" } });

  it("sorts a new column ascending, from the first page", () => {
    const list = sorted();
    list().setPage(2);
    list().toggleSort("site");
    expect(list().sort).toEqual({ field: "site", dir: "asc" });
    expect(list().page).toBe(1);
  });

  it("flips the same column, and keeps the page", () => {
    const list = sorted();
    list().setPage(2);
    list().toggleSort("name");
    expect(list().sort).toEqual({ field: "name", dir: "desc" });
    expect(list().page).toBe(2);
    list().toggleSort("name");
    expect(list().sort).toEqual({ field: "name", dir: "asc" });
  });

  it("sorts ascending again after a descending column", () => {
    const list = sorted();
    list().toggleSort("name");
    list().toggleSort("mastertag");
    expect(list().sort).toEqual({ field: "mastertag", dir: "asc" });
  });

  it("does nothing on a list that does not sort", () => {
    const state = initialListState<{ search: string }, "name">({ filters: { search: "" } });
    expect(listReducer(state, { type: "sort", field: "name" })).toBe(state);
  });
});

describe("the list pages' filters", () => {
  it("Audit: a merge request state set on the Merge Requests tab still counts on Commits", () => {
    const list = render({ filters: { search: "", repo: "all", mrState: "all" } });
    list().setFilter("mrState", "merged");
    expect(list().hasActive).toBe(true);
    // the tab is the page's: changing it is a first page, and nothing else
    list().setPage(2);
    list().setPage(1);
    expect(list().filters.mrState).toBe("merged");
  });

  it("Clusters: an owner number set back to any is not a filter", () => {
    expect(hasActiveFilters({ merkaz: null, anaf: null }, { merkaz: null, anaf: null })).toBe(false);
    expect(hasActiveFilters({ merkaz: null, anaf: null }, { merkaz: "2", anaf: null })).toBe(true);
  });
});

describe("the search filter", () => {
  it("searches nothing while it is only blanks", () => {
    expect(searchQuery("")).toBeNull();
    expect(searchQuery("   ")).toBeNull();
  });

  it("is lowercased, and its blanks are kept", () => {
    expect(searchQuery("Lynx")).toBe("lynx");
    expect(searchQuery(" Lynx ")).toBe(" lynx ");
  });

  it("finds its words in any of the texts, whatever their case", () => {
    expect(holdsQuery("lynx", ["Create ocp4-prod-LYNX-site1", "alice"])).toBe(true);
    expect(holdsQuery("lynx", ["owl", ""])).toBe(false);
    expect(holdsQuery(" lynx", ["a lynx"])).toBe(true);
    expect(holdsQuery(" lynx", ["lynx"])).toBe(false);
  });
});
