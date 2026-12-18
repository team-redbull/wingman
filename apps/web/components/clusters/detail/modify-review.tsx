"use client";

import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ReviewDialog } from "@/components/common/review-dialog";
import { YamlDiffViewer } from "@/components/common/yaml-diff-viewer";
import { offerKey, SwapOffers } from "@/components/policies/swap-offers";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { computeFullFileDiff } from "@/lib/diff";
import type { PolicySwaps, PolicySwapsRequest, SwapOffer } from "@/types";

/** What Confirm sends: the file, and the summary of the swaps taken with it. */
export interface ModifyRequest {
  content: string;
  summary: string;
}

/** The request for the review's swaps: every offer while none is unticked, else the ticked ones. */
function requestOf(edited: string, offers: SwapOffer[] | undefined, unticked: ReadonlySet<string>): PolicySwapsRequest {
  if (unticked.size === 0 || !offers) return { content: edited, chosen: null };
  return { content: edited, chosen: offers.filter((o) => !unticked.has(offerKey(o))).map(({ policy, nodepool }) => ({ policy, nodepool })) };
}

/**
 * Edit cluster's review (ADR-0076, point 3): the edit against the file it
 * started from, and, when the edit already changes a NodePool's machine
 * configs or tuning, each pending replacement for that NodePool as a ticked
 * checkbox. The diff and what Confirm sends are the file with the ticked
 * ones written by day1. An admin's: a viewer has no Edit.
 */
export function ModifyReview({ name, where, open, onOpenChange, base, edited, isPending, onConfirm }: {
  name: string;
  where: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  base: string;
  edited: string;
  isPending: boolean;
  onConfirm: (request: ModifyRequest) => void;
}) {
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const first = useQuery<PolicySwaps>({
    queryKey: day1Keys.clusters.policySwaps(name, JSON.stringify(requestOf(edited, undefined, new Set()))),
    queryFn: () => day1Api.policies.swaps(name, where, requestOf(edited, undefined, new Set())),
    enabled: open,
    retry: false,
  });
  const body = requestOf(edited, first.data?.offers, unticked);
  const swaps = useQuery<PolicySwaps>({
    queryKey: day1Keys.clusters.policySwaps(name, JSON.stringify(body)),
    queryFn: () => day1Api.policies.swaps(name, where, body),
    enabled: open && first.isSuccess,
    placeholderData: keepPreviousData,
    retry: false,
  });
  // Without an answer (an older day1, an error) the edit goes as it is: the swaps are an offer
  const content = swaps.data?.content ?? (first.isError ? edited : first.data?.content ?? edited);
  const taken = (swaps.data?.offers ?? []).filter((o) => !unticked.has(offerKey(o)));
  const summary = taken.length > 0
    ? `Modify cluster ${name} via Wingman, with ${taken.map((o) => `${o.policy} on ${o.name}`).join(", ")}`
    : `Modify cluster ${name} via Wingman`;
  const settling = open && !first.isError && (first.isFetching || swaps.isFetching);
  const toggle = (offer: SwapOffer, ticked: boolean) =>
    setUnticked((was) => {
      const next = new Set(was);
      if (ticked) next.delete(offerKey(offer));
      else next.add(offerKey(offer));
      return next;
    });

  return (
    <ReviewDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setUnticked(new Set());
        onOpenChange(next);
      }}
      title={`Review: Modify Cluster "${name}"`}
      description="Full file shown — green lines added, red lines removed. If the file changed since you started editing, the MR is refused and nothing is overwritten."
      onConfirm={() => onConfirm({ content, summary })}
      isPending={isPending}
      confirmDisabled={settling}
      confirmLabel="Confirm — Create MR"
      size="xl"
    >
      {/* The decision first, then what it writes */}
      <SwapOffers swaps={swaps.data ?? first.data} unticked={unticked} onToggle={toggle} />
      <YamlDiffViewer diff={computeFullFileDiff(base, content)} />
    </ReviewDialog>
  );
}
