"use client";

import { Plus } from "lucide-react";
import { Combobox } from "@/components/ui/combobox";
import { poolLabel } from "@/lib/logical-names";
import { cn } from "@/lib/utils";
import { addOptions, takesTypedType, typedAddOption } from "./add-type";
import type { PoolView } from "./model";
import { PRESS } from "./styles";
import type { PoolActions } from "./use-nodepools-editor";

const usedBy = (pool: PoolView) => new Set(pool.types.map((t) => t.nodeType));

/** Whether a logical nodepool has a node type to add: one to copy its configuration from, and a node type listed or typed. */
export function offersAdd(pool: PoolView, actions: PoolActions): boolean {
  if (pool.source === null || actions.nodeTypes === undefined) return false;
  return takesTypedType(actions.zones) || addOptions(actions.nodeTypes, usedBy(pool)).length > 0;
}

/**
 * **+ Add node type**: a ghost button opening the MCE's node types the
 * logical nodepool does not use, and, where the hub did not list them, a node
 * type of the convention typed by name. Nothing to add (and nothing to type):
 * no button. Its zones start at 0.
 */
export function AddNodeType({ pool, actions, testId }: { pool: PoolView; actions: PoolActions; testId: string }) {
  if (!offersAdd(pool, actions)) return null;
  const used = usedBy(pool);
  const options = addOptions(actions.nodeTypes, used);
  const typing = takesTypedType(actions.zones);
  return (
    <Combobox
      size="sm"
      className={cn(
        "w-auto gap-1 border-transparent bg-transparent pr-2 pl-1.5 text-xs text-muted-foreground shadow-none dark:bg-transparent",
        "hover:bg-muted hover:text-foreground dark:hover:bg-muted/50",
        PRESS
      )}
      leading={<Plus className="size-3.5" aria-hidden />}
      contentClassName="min-w-80 max-w-[calc(100vw-2rem)]"
      options={options}
      value={null}
      onValueChange={(name) => name && actions.addNodeType(pool, name)}
      placeholder="Add node type"
      searchPlaceholder={typing ? "Search or type a node type, e.g. c200-mtl" : "Search node types"}
      emptyMessage={typing ? "No node type matches: type one like c200-mtl." : "No node type matches."}
      typed={typing ? (query) => typedAddOption(query, actions.zones, used) : undefined}
      aria-label={`Nodepool ${poolLabel(pool.name)}: add node type`}
      data-testid={`${testId}-add-node-type`}
    />
  );
}
