"use client";

import { ChevronRight } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { PoolCard } from "./pool-card";
import { PRESS, TIP } from "./styles";
import type { PoolActions, PoolCard as Card } from "./use-nodepools-editor";

/** The NodePools of no logical nodepool (an older cluster's, ADR-0075 point 8): one line, their names in its tooltip; it opens YAML. */
function Others({ others, onYaml }: { others: { index: number; name: string }[]; onYaml: () => void }) {
  if (others.length === 0) return null;
  return (
    <Tooltip>
      <TooltipTrigger
        render={<button type="button" onClick={onYaml} />}
        className={cn(
          "flex w-full items-center gap-1.5 rounded-lg border border-dashed px-3 py-2 text-left text-xs text-muted-foreground",
          "outline-none hover:bg-muted/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
          PRESS
        )}
        data-testid="edit-logical-pools-others"
      >
        <span className="font-medium text-foreground tabular-nums">
          {others.length} other NodePool{others.length === 1 ? "" : "s"}
        </span>{" "}
        <span>· edit in YAML</span>
        <span className="sr-only">: {others.map((o) => o.name).join(", ")}</span>
        <ChevronRight className="ml-auto size-3.5" aria-hidden />
      </TooltipTrigger>
      <TooltipContent className={TIP}>
        <span className="block opacity-80">In no logical nodepool</span>
        {others.map((o) => (
          <span key={o.index} className="block font-mono">{o.name}</span>
        ))}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * The Nodepools view of the cluster file (ADR-0072, ADR-0075): a card per
 * logical nodepool, then the NodePools of none in one line that opens YAML,
 * then (with `DAY1_MULTI_INFRAENV_NODEPOOLS`) each NodePool's InfraEnvs.
 */
export function NodepoolsView({ cards, others, actions, onYaml, children }: {
  cards: Card[];
  others: { index: number; name: string }[];
  actions: PoolActions;
  onYaml: () => void;
  /** Below the cards: the InfraEnvs section, when on. */
  children?: React.ReactNode;
}) {
  return (
    <section className="space-y-2 p-2 sm:p-3" aria-label="Nodepools" data-testid="edit-logical-pools">
      {cards.length > 0 && (
        <ul className="space-y-2">
          {cards.map((card) => (
            <PoolCard key={card.pool.name} card={card} actions={actions} />
          ))}
        </ul>
      )}
      <Others others={others} onYaml={onYaml} />
      {children}
    </section>
  );
}
