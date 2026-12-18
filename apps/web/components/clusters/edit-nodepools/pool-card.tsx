"use client";

import { AlertTriangle } from "lucide-react";
import { poolLabel } from "@/lib/logical-names";
import { AddNodeType, offersAdd } from "./add-node-type";
import { ConfigLine } from "./config-line";
import type { PoolView, TypeView } from "./model";
import type { PoolActions, PoolCard as Card } from "./use-nodepools-editor";
import { ZoneCell } from "./zone-cell";

/**
 * One node type: its name, then its zones inline in cells of one width, so
 * a zone sits under the same zone of the node type above; wrapping on a
 * narrow screen, under the name.
 */
function TypeRow({ pool, type, actions, testId, trashSlot }: { pool: PoolView; type: TypeView; actions: PoolActions; testId: string; trashSlot: boolean }) {
  return (
    <li className="flex flex-col gap-x-4 gap-y-1.5 px-2.5 py-2 sm:flex-row sm:items-center sm:px-3" data-testid={`${testId}-type-${type.nodeType}`}>
      <span className="min-w-0 truncate font-mono text-xs font-medium sm:w-36 sm:shrink-0" title={type.nodeType}>
        {type.nodeType}
      </span>
      <ul className="flex flex-1 flex-wrap items-center gap-2" aria-label={`Node type ${type.nodeType}`}>
        {type.rows.map((row) => (
          <ZoneCell key={`${row.infraEnv}-${row.zone ?? ""}-${row.index ?? "new"}`} pool={pool} row={row} actions={actions} testId={`${testId}-row-${row.name}`} trashSlot={trashSlot} />
        ))}
      </ul>
    </li>
  );
}

/**
 * One logical nodepool while the file is edited (ADR-0075): its name and
 * nodes, a dot once the edit changed it, its one configuration with its
 * scale-down policy, a row per node type with its zones, and **Add node
 * type**. A NodePool whose configuration is no longer the first's is named.
 */
export function PoolCard({ card, actions }: { card: Card; actions: PoolActions }) {
  const { pool } = card;
  const testId = `edit-pool-${pool.name || "-"}`;
  const name = poolLabel(pool.name);
  const trashSlot = pool.types.some((t) => t.rows.some((r) => r.index !== null && actions.isEmpty(r)));
  return (
    <li className="overflow-hidden rounded-lg border bg-card text-xs" data-testid={testId} data-changed={card.changed ? "" : undefined}>
      <div className="flex items-center gap-2 px-3 pt-2.5 pb-2">
        <h4 className="min-w-0 truncate text-sm font-medium">{name}</h4>
        {card.changed && (
          <span className="size-1.5 shrink-0 rounded-full bg-primary" title="Changed in this edit" data-testid={`${testId}-changed`}>
            <span className="sr-only">changed</span>
          </span>
        )}
        {!pool.flavor && (
          <span className="rounded-full border px-1.5 text-[10px] text-muted-foreground" title="Not one of the flavor's nodepools: kept, never added to">
            not the flavor&apos;s
          </span>
        )}
        <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums" data-testid={`${testId}-nodes`}>
          {card.nodes} {card.nodes === 1 ? "node" : "nodes"}
        </span>
      </div>
      <ConfigLine
        chips={card.chips}
        policy={card.policy}
        onPolicy={(policy) => actions.setPolicy(card, policy)}
        policyLocked={card.locks.policy}
        flavor={actions.flavor}
        name={name}
        testId={testId}
      />
      {pool.types.length > 0 ? (
        <ul className="divide-y divide-border/60 border-t border-border/60">
          {pool.types.map((type) => (
            <TypeRow key={type.nodeType} pool={pool} type={type} actions={actions} testId={testId} trashSlot={trashSlot} />
          ))}
        </ul>
      ) : (
        <p className="border-t border-border/60 px-3 py-2 text-muted-foreground" data-testid={`${testId}-none`}>
          No NodePool yet · its first is added in YAML
        </p>
      )}
      {(offersAdd(pool, actions) || pool.differing.length > 0) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/60 px-2 py-1.5">
          <AddNodeType pool={pool} actions={actions} testId={testId} />
          {pool.differing.length > 0 && (
            <p className="flex min-w-0 items-start gap-1.5 px-1 text-status-warning-fg" role="status">
              <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0 break-words">
                {pool.differing.join(", ")}: another configuration than the first NodePool
              </span>
            </p>
          )}
        </div>
      )}
    </li>
  );
}
