"use client";

import { AlertTriangle, Repeat2 } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import type { PolicySwaps, SwapOffer } from "@/types";

export const offerKey = (offer: Pick<SwapOffer, "policy" | "nodepool">) => `${offer.policy}:${offer.nodepool}`;

/**
 * The replacements an edit may take with it (ADR-0076, point 3): one ticked
 * checkbox per policy and NodePool the edit already changes, which the
 * person may untick; the diff above shows what is ticked. A network one says
 * its risk in one line.
 */
export function SwapOffers({ swaps, unticked, onToggle }: {
  swaps: PolicySwaps | undefined;
  unticked: ReadonlySet<string>;
  onToggle: (offer: SwapOffer, ticked: boolean) => void;
}) {
  if (!swaps || (swaps.offers.length === 0 && swaps.uneditable.length === 0)) return null;
  const networkTicked = swaps.offers.some((o) => o.network && !unticked.has(offerKey(o)));
  return (
    <section className="mt-3 grid gap-2 rounded-lg border bg-muted/30 px-3 py-2.5" aria-label="Replacements" data-testid="swap-offers">
      <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Repeat2 className="size-3.5" aria-hidden />
        This change rolls these NodePools: take the pending replacements with it
      </h3>
      <ul className="grid gap-1.5">
        {swaps.offers.map((offer) => {
          const key = offerKey(offer);
          const ticked = !unticked.has(key);
          return (
            <li key={key} className="flex items-start gap-2 text-xs" data-testid={`swap-offer-${key}`}>
              <Checkbox checked={ticked} onCheckedChange={(next) => onToggle(offer, next)} aria-label={`${offer.policy} on ${offer.name}`} className="mt-0.5" />
              <button type="button" onClick={() => onToggle(offer, !ticked)} className="grid min-w-0 gap-0.5 text-left" tabIndex={-1}>
                <span className="truncate">
                  <span className="font-medium">{offer.policy}</span>
                  <span className="text-muted-foreground"> · {offer.name}</span>
                </span>
                <span className="truncate font-mono text-[11px] text-muted-foreground">
                  {offer.replaced.join(", ")} → {offer.added.join(", ") || "already listed"}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {networkTicked && (
        <p className="flex items-start gap-1.5 text-xs text-status-warning-fg" data-testid="swap-risk">
          <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
          A template that does not fit the NICs leaves nodes without network.
        </p>
      )}
      {swaps.uneditable.length > 0 && (
        <p className="text-xs text-status-warning-fg" data-testid="swap-uneditable">
          Not written: {swaps.uneditable[0]} Edit it in YAML instead.
        </p>
      )}
    </section>
  );
}
