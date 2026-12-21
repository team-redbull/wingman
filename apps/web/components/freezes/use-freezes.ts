"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { blockingFreeze, blockingPaths, readOnlyBlock, type FreezeTarget, type WriteBlock } from "@/lib/freezes";
import { useAuthStore } from "@/stores/auth-store";
import { useShownNetwork } from "@/stores/network-store";
import type { FreezeBoard, MRDetail, PolicyDocument } from "@/types";

/**
 * Every change freeze (ADR-0079), everyone's read: the top bar, the write
 * buttons and the Policies page share it. Read again each minute, so a freeze
 * that starts or ends while a page is open shows without a reload.
 */
export function useFreezeBoard() {
  const signedIn = useAuthStore((s) => s.user !== null);
  return useQuery<FreezeBoard>({
    queryKey: day1Keys.policies.freezes,
    queryFn: day1Api.policies.freezes,
    enabled: signedIn,
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: false,
  });
}

/**
 * The active freeze that refuses a write reaching `target`, or `null`. While
 * another network is shown, every write is held as read-only (ADR-0081).
 */
export function useFrozen(target: FreezeTarget): WriteBlock | null {
  const board = useFreezeBoard().data;
  const shown = useShownNetwork();
  return shown ? readOnlyBlock(shown) : blockingFreeze(board, target);
}

/** The active freeze covering any of the files a merge request changes, or `null`; read-only as `useFrozen`. */
export function useFrozenPaths(paths: string[]): WriteBlock | null {
  const board = useFreezeBoard().data;
  const shown = useShownNetwork();
  return shown ? readOnlyBlock(shown) : blockingPaths(board, paths);
}

/** What a freeze write is: a new one (the red button), or a Lift. */
export type FreezeWrite =
  | { action: "create"; document: PolicyDocument }
  | { action: "lift"; name: string; lastCommitId: string | null };

/** Open the freeze's merge request; the bar and the Policies page read again. */
export function useFreezeWrite() {
  const queryClient = useQueryClient();
  return useMutation<MRDetail, unknown, FreezeWrite>({
    mutationFn: (write) =>
      write.action === "create"
        ? day1Api.policies.create(write.document)
        : day1Api.policies.lift(write.name, write.lastCommitId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: day1Keys.policies.all });
      queryClient.invalidateQueries({ queryKey: day1Keys.approvals.all });
    },
  });
}
