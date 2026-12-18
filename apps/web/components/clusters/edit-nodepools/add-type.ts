/**
 * Add node type in Edit cluster (ADR-0075, its 2026-12-18 amendment): the
 * MCE's node types a logical nodepool does not use yet, and, unless the MCE's
 * hub listed them (then they are the truth), a node type of the convention
 * typed by name (`c200-kv2`), spread over the MCE's zones as New Cluster's
 * node type field spreads one (`lib/node-type-choices.ts`). Its zones start at
 * 0: adding a node type adds no NodePool until a zone is raised.
 */

import type { ComboboxOption } from "@/components/ui/combobox";
import { takesTyped, typedNodeType, withTyped } from "@/lib/node-type-choices";
import { describeNodeType, isNodeTypeName } from "@/lib/node-types";
import type { MceZones, NodeType } from "@/types";

/** The MCE's node types a logical nodepool may add: those it does not use, each with a zone. */
export function addOptions(nodeTypes: readonly NodeType[] | null | undefined, used: ReadonlySet<string>): ComboboxOption[] {
  return (nodeTypes ?? [])
    .filter((t) => !used.has(t.name) && t.zones.length > 0)
    .map((t) => ({ value: t.name, label: t.name, description: describeNodeType(t) }));
}

/** Whether a node type can be typed here: the MCE's hub did not list them, and its zones are known. */
export const takesTypedType = (zones: MceZones | null | undefined): boolean => takesTyped(zones) && (zones?.zones.length ?? 0) > 0;

/** What a typed name offers: a node type of the convention the nodepool does not use, in each of the MCE's zones; `null` for anything else. */
export function typedAddOption(query: string, zones: MceZones | null | undefined, used: ReadonlySet<string>): ComboboxOption | null {
  if (!takesTypedType(zones) || !isNodeTypeName(query) || used.has(query)) return null;
  const where = typedNodeType(query, zones).zones.map((z) => z.zone).join(", ");
  return { value: query, label: query, description: `Not listed: one row per zone (${where}), not checked on the MCE` };
}

/**
 * The node types the editor reads: the MCE's, and each typed one a nodepool
 * added, spread over the zones. `undefined` while the MCE's are read.
 */
export function knownTypes(
  listed: readonly NodeType[] | null | undefined,
  zones: MceZones | null | undefined,
  added: Readonly<Record<string, readonly string[]>>
): NodeType[] | null | undefined {
  if (listed === undefined) return undefined;
  const typed = Object.values(added).flat().filter(isNodeTypeName);
  if (typed.length === 0 || !takesTypedType(zones)) return listed === null ? null : [...listed];
  return withTyped(listed, zones, typed);
}
