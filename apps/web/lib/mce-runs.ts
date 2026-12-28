/**
 * Starting the platform's create-upi-cluster (a Customer MCE) and
 * add-server-to-upi (nodes of an MCE or a seed) and reading their runs
 * (ADR-0082). Wingman only starts them: their steps and checks are the
 * workflows', and no phase is listed here. A start is sent once and never
 * retried (ADR-0006); whatever its answer, the runs are read again.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isApiError } from "@/lib/api-client";
import { day1Api, day1Keys } from "@/lib/api/day1";
import type { AddMceNodes, AddServersResult, CreateMce, MceRuns, MceValues, NodeCandidates, OwnNodes, StartedMceRun } from "@/types";

/** The runs are read again every 10 s while a page shows them, as Inventory's add-server runs are. */
const RUNS_REFRESH_MS = 10_000;
/** An MCE's own nodes, while its page shows them. */
const NODES_REFRESH_MS = 30_000;

/** A problem is day1's answer: show it, don't ask again. */
const retryUnlessProblem = (count: number, error: unknown) => !isApiError(error) && count < 2;

/** Both workflows' runs and whether each may be started here; one read, shared by Customer MCEs and an MCE's page. */
export function useMceRuns({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery<MceRuns>({
    queryKey: day1Keys.mces.runs,
    queryFn: day1Api.mces.runs,
    staleTime: 5_000,
    refetchInterval: RUNS_REFRESH_MS,
    retry: retryUnlessProblem,
    enabled,
  });
}

/** What each Customer MCE's `values.yaml` sets, read when Create MCE opens. */
export function useMceValues() {
  return useQuery<MceValues[]>({ queryKey: day1Keys.mces.values, queryFn: day1Api.mces.values, staleTime: 60_000, retry: retryUnlessProblem });
}

/** Start create-upi-cluster for a new Customer MCE at `site`. */
export function useCreateMce() {
  const client = useQueryClient();
  return useMutation<StartedMceRun, unknown, { site: string; body: CreateMce }>({
    mutationFn: ({ site, body }) => day1Api.mces.create(site, body),
    retry: false,
    onSettled: () => {
      void client.invalidateQueries({ queryKey: day1Keys.mces.runs });
      void client.invalidateQueries({ queryKey: day1Keys.fleet.allMces });
    },
  });
}

/** The MCE's or the seed's own nodes, for its page. */
export function useMceNodes(mce: string) {
  return useQuery<OwnNodes>({
    queryKey: day1Keys.mces.nodes(mce),
    queryFn: () => day1Api.mces.nodes(mce),
    staleTime: 10_000,
    refetchInterval: NODES_REFRESH_MS,
    retry: retryUnlessProblem,
  });
}

/** The free servers a node of `mce` can be made of, read when the dialog opens. */
export function useNodeCandidates(mce: string) {
  return useQuery<NodeCandidates>({
    queryKey: day1Keys.mces.nodeCandidates(mce),
    queryFn: () => day1Api.mces.nodeCandidates(mce),
    staleTime: 10_000,
    retry: retryUnlessProblem,
  });
}

/** Start add-server-to-upi: servers join `mce` itself as nodes, a run each. */
export function useAddMceNodes(mce: string) {
  const client = useQueryClient();
  return useMutation<AddServersResult, unknown, AddMceNodes>({
    mutationFn: (body) => day1Api.mces.addNodes(mce, body),
    retry: false,
    onSettled: () => {
      void client.invalidateQueries({ queryKey: day1Keys.mces.runs });
      void client.invalidateQueries({ queryKey: day1Keys.mces.nodeCandidates(mce) });
    },
  });
}

/**
 * After these the dialog sends nothing more, and the runs say what happened:
 * a start with no answer, one refused because it already runs or exists, and
 * a workflow that is not here (ADR-0006).
 */
export const isSettledStart = (error: unknown): boolean =>
  isApiError(error, "AMBIGUOUS_WRITE") || isApiError(error, "FEATURE_DISABLED") || isApiError(error, 409);

/** The heading of a start that did not succeed; the problem's lines go under it. `where` is where its run would show. */
export function startRefusal(error: unknown, where: string): string {
  return isApiError(error, "AMBIGUOUS_WRITE") ? `No answer: it may have started. Look at ${where} before sending again.` : "Not started.";
}
