import { useMemo, useReducer } from "react";
import {
  initialListState,
  listApi,
  listReducer,
  type ListOptions,
  type ListSort,
  type ListStateApi,
  type SortedListStateApi,
} from "@/lib/list-state";

/**
 * A list page's filters and paging, and its sort when it sorts, in React
 * state (the rules: lib/list-state.ts). `options` is read once, as
 * `useState`'s first value is.
 */
export function useListState<F extends object>(options: ListOptions<F>): ListStateApi<F>;
export function useListState<F extends object, S extends string>(options: ListOptions<F, S> & { sort: ListSort<S> }): SortedListStateApi<F, S>;
export function useListState<F extends object, S extends string>(options: ListOptions<F, S>) {
  const [state, dispatch] = useReducer(listReducer<F, S>, options, initialListState<F, S>);
  return useMemo(() => listApi(state, dispatch), [state]);
}
