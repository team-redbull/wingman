"use client";

import { useCallback, useSyncExternalStore } from "react";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { isApiError } from "@/lib/api-client";
import type { ConfigFilter } from "@/lib/configs";
import { toastMrOpened } from "@/lib/mr-toast";
import { useDebounced } from "@/hooks/use-debounced";
import type { ConfigList, MRDetail, NewConfigCheck, NewConfigRequest } from "@/types";

/**
 * Every config and what uses it (ADR-0077): an admin's read, under
 * `AdminsOnly`, shared by the page, the sidebar's count and the
 * Infrastructure overview. `enabled` false reads nothing (a viewer's sidebar).
 */
export function useConfigs(enabled = true) {
  return useQuery<ConfigList>({ queryKey: day1Keys.configs.all, queryFn: day1Api.configs.list, staleTime: 60_000, enabled });
}

/**
 * Open the merge request that deletes one config, say so with a link to its
 * review, and read the list again. A refusal because something uses it now
 * (`CONFIG_IN_USE`) reads the list again too, so the row says who.
 */
export function useDeleteConfig(onDone: () => void) {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation<MRDetail, unknown, { path: string; lastCommitId: string | null }>({
    mutationFn: ({ path, lastCommitId }) => day1Api.configs.remove(path, lastCommitId),
    onSuccess: (mr) => {
      toastMrOpened(mr, router.push, "Delete MR");
      queryClient.invalidateQueries({ queryKey: day1Keys.configs.all });
      queryClient.invalidateQueries({ queryKey: day1Keys.approvals.all });
      onDone();
    },
    onError: (error) => {
      if (isApiError(error, "CONFIG_IN_USE")) queryClient.invalidateQueries({ queryKey: day1Keys.configs.all });
    },
  });
}

/**
 * What day1 says of a new config's name and Butane, read again a moment after
 * they change; the last answer stays shown while the next is read. Nothing
 * while there is no name.
 */
export function useNewConfigCheck(request: NewConfigRequest) {
  const body = useDebounced(request.name ? JSON.stringify(request) : null, 300);
  return useQuery<NewConfigCheck>({
    queryKey: day1Keys.configs.check(body ?? ""),
    queryFn: () => day1Api.configs.check(JSON.parse(body ?? "{}") as NewConfigRequest),
    enabled: body !== null,
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 10_000,
  });
}

/** Open the MR that adds a new config, say so with a link to its review, and read the lists again. */
export function useCreateConfig(onDone: () => void) {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation<MRDetail, unknown, NewConfigRequest>({
    mutationFn: (request) => day1Api.configs.create(request),
    onSuccess: (mr) => {
      toastMrOpened(mr, router.push, "Config MR");
      queryClient.invalidateQueries({ queryKey: day1Keys.configs.all });
      queryClient.invalidateQueries({ queryKey: day1Keys.approvals.all });
      onDone();
    },
  });
}

/** Whoever reads the filter, told when it is set here: `replaceState` fires no event. */
const listeners = new Set<() => void>();

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  window.addEventListener("popstate", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("popstate", onChange);
  };
}

/**
 * The page's filter, `?show=unused` in the URL (the overview's Attention
 * card links there). A change replaces the history entry, as the clusters
 * list's filters do. Read without `useSearchParams`, so the page needs no
 * Suspense boundary.
 */
export function useConfigFilter(): [ConfigFilter, (next: ConfigFilter) => void] {
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => "");
  const filter: ConfigFilter = new URLSearchParams(search).get("show") === "unused" ? "unused" : "all";
  const set = useCallback((next: ConfigFilter) => {
    const url = new URL(window.location.href);
    if (next === "unused") url.searchParams.set("show", "unused");
    else url.searchParams.delete("show");
    window.history.replaceState(null, "", url);
    listeners.forEach((listener) => listener());
  }, []);
  return [filter, set];
}
