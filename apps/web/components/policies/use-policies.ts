"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useDebounced } from "@/hooks/use-debounced";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { toastMrOpened } from "@/lib/mr-toast";
import type { MRDetail, PolicyDocument, PolicyPreview, PolicyStatus } from "@/types";

/** Every policy and what it finds today (ADR-0076): an admin's read, under `AdminsOnly`. */
export function usePolicies() {
  return useQuery<PolicyStatus[]>({ queryKey: day1Keys.policies.all, queryFn: day1Api.policies.list, staleTime: 30_000 });
}

/**
 * What the form's policy would find, read again a moment after it changes;
 * the last answer stays shown while the next one is read. Nothing while the
 * form cannot be sent.
 */
export function usePolicyPreview(document: PolicyDocument | null) {
  const body = useDebounced(document ? JSON.stringify(document) : null, 300);
  return useQuery<PolicyPreview>({
    queryKey: day1Keys.policies.preview(body ?? ""),
    queryFn: () => day1Api.policies.preview(JSON.parse(body ?? "{}") as PolicyDocument),
    enabled: body !== null,
    placeholderData: keepPreviousData,
    retry: false,
    staleTime: 10_000,
  });
}

/** What a policy write is: a new one, a change of `name`, its removal, or a done replacement's retirement. */
export type PolicyWrite =
  | { action: "create"; document: PolicyDocument }
  | { action: "update"; name: string; lastCommitId: string | null; document: PolicyDocument }
  | { action: "remove"; name: string; lastCommitId: string | null }
  | { action: "retire"; name: string; lastCommitId: string | null };

/** Open the write's merge request, say so with a link to its review, and read the lists again. */
export function usePolicyWrite(onDone: () => void) {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation<MRDetail, unknown, PolicyWrite>({
    mutationFn: (write) => {
      if (write.action === "create") return day1Api.policies.create(write.document);
      if (write.action === "update") return day1Api.policies.update(write.name, write.lastCommitId, write.document);
      if (write.action === "retire") return day1Api.policies.retire(write.name, write.lastCommitId);
      return day1Api.policies.remove(write.name, write.lastCommitId);
    },
    onSuccess: (mr) => {
      toastMrOpened(mr, router.push, "Policy MR");
      queryClient.invalidateQueries({ queryKey: day1Keys.policies.all });
      queryClient.invalidateQueries({ queryKey: day1Keys.approvals.all });
      // A policy's MR names configs (its to) or deletes them (Retire): what uses each changed (ADR-0077)
      queryClient.invalidateQueries({ queryKey: day1Keys.configs.all });
      onDone();
    },
  });
}
