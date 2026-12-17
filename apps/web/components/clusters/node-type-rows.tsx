"use client";

import { Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { describeNodeType } from "@/lib/node-types";
import { addNodeType, moreNodeTypes, NODE_TYPE, removeNodeType } from "@/lib/zone-form";
import { ZoneRows, type ZoneRowsContext } from "@/components/clusters/zone-rows";
import type { NodeType } from "@/types";

type Pool = Record<string, unknown>;

/** What the rows and the Add node type read: the zone rows' context and the MCE's node types. */
export interface NodeTypeRowsContext extends ZoneRowsContext {
  nodeTypes: NodeType[] | undefined;
  loading: boolean;
}

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/**
 * Another node type for the logical nodepool (ADR-0075): the MCE's node types
 * it does not use yet. Each NodePool of the added one gets this nodepool's
 * name and configuration; its zones start at 0, so adding one adds no node.
 */
export function AddNodeType({ index, pool, context }: { index: number; pool: Pool; context: NodeTypeRowsContext }) {
  const used = new Set([text(pool[NODE_TYPE]), ...moreNodeTypes(pool)]);
  const options = (context.nodeTypes ?? [])
    .filter((t) => !used.has(t.name) && t.zones.length > 0)
    .map((t) => ({ value: t.name, label: t.name, description: describeNodeType(t) }));
  if (!text(pool[NODE_TYPE]) || context.nodeTypes === undefined) return null;
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid={`nodepool-${index}-add-node-type`}>
      <Plus className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
      <Combobox
        className="w-64"
        options={options}
        value={null}
        onValueChange={(name) => name && context.setPool(index, addNodeType(pool, name, context.nodeTypes))}
        disabled={context.loading || options.length === 0}
        placeholder={options.length === 0 ? "No other node type on this MCE" : "Add node type…"}
        searchPlaceholder="Search node types…"
        emptyMessage="No node type matches."
        aria-label={`Nodepool ${index + 1}: add node type`}
        data-testid={`nodepool-${index}-add-node-type-select`}
      />
      <span className="text-xs text-muted-foreground">same name and configuration; its zones start at 0</span>
    </div>
  );
}

/**
 * A logical nodepool's rows (ADR-0075): its first node type's zone rows, then
 * each other node type it spans with its own, a heading and a Remove; then
 * Add node type. One node type alone has no heading: it is the picker's.
 */
export function NodeTypeRows({ index, pool, types, context, problem }: {
  index: number;
  pool: Pool;
  types: NodeType[];
  context: NodeTypeRowsContext;
  problem: string | undefined;
}) {
  const several = types.length > 1;
  const first = text(pool[NODE_TYPE]);
  return (
    <div className="space-y-4" data-testid={`nodepool-${index}-node-types`}>
      {types.map((type, j) => {
        const extra = type.name !== first;
        const group = j === 0 && !extra ? `nodepool-${index}` : `nodepool-${index}-type-${type.name}`;
        return (
          <section key={type.name} className="space-y-1.5" aria-label={`Node type ${type.name}`} data-testid={`${group}-node-type-rows`}>
            {several && (
              <div className="flex items-center gap-2 text-xs">
                <span className="font-medium text-foreground">Node type</span>
                <span className="font-mono">{type.name}</span>
                {extra && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() => context.setPool(index, removeNodeType(pool, type.name, context.nodeTypes))}
                    aria-label={`Remove node type ${type.name} from nodepool ${index + 1}`}
                    data-testid={`${group}-remove`}
                  >
                    <X /> Remove
                  </Button>
                )}
              </div>
            )}
            <ZoneRows index={index} pool={pool} type={type} context={context} problem={j === types.length - 1 ? problem : undefined} group={group} named={several} />
          </section>
        );
      })}
      <AddNodeType index={index} pool={pool} context={context} />
    </div>
  );
}
