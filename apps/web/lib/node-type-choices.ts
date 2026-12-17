/**
 * The create form's node types where the MCE is not read (ADR-0072's 2026-12-02 amendment).
 *
 * Day1 answers the MCE's node types and zones from its hub (`source: hub`,
 * every zone confirmed: the truth) or, with live status off or the hub
 * unreadable, from the day1 repo (`source: day1`: the node types its cluster
 * files name, spread over the site's zones, none confirmed). From the repo the
 * form also takes a node type it does not list, typed or a flavor's preset: one
 * of the convention (`c200-kv2`) is spread over the zones like a listed one,
 * each zone's InfraEnv `<node type>-<zone>`; any other name (`dell-r660-…`, or
 * an InfraEnv with its zone) is one NodePool on that name, as before. With the
 * hub, the list alone: a name it lacks is a node type the MCE does not have.
 *
 * A typed name of the convention is the node type spread over the zones. An
 * unzoned InfraEnv of that very name (`c300-mtl`, servers that can't be zoned)
 * is one more row only where day1's list has it (ADR-0072's 2026-12-17
 * amendment): then the listed node type is kept, with that row and the zones.
 */

import { infraEnvName, isNodeTypeName, splitInfraEnv } from "@/lib/node-types";
import type { MceZones, NodeType } from "@/types";

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$/;
const isMap = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** Whether the picker takes a node type it does not list: unless the MCE's hub listed them (then they are the truth). */
export const takesTyped = (zones: MceZones | null | undefined): boolean => zones?.source !== "hub";

/** Whether `name` could be typed as a node type: one DNS label. */
export const typeable = (name: string): boolean => DNS_LABEL.test(name);

/**
 * A node type the list lacks, as the form spreads it: one of the convention
 * over every zone of the MCE's site, each `<node type>-<zone>`; any other name
 * one NodePool on itself. None is confirmed. No zones known: none (the form
 * says to type the node type with its zone).
 */
export function typedNodeType(name: string, zones: MceZones | null | undefined): NodeType {
  if (!isNodeTypeName(name)) {
    return { name, source: "day1", zones: [{ zone: splitInfraEnv(name).zone, infra_env: name, confirmed: false }] };
  }
  const spread = (zones?.zones ?? []).map((z) => ({ zone: z.zone, infra_env: infraEnvName(name, z.zone), confirmed: false }));
  return { name, source: "day1", zones: spread };
}

/** Each nodepool's `node_type` and the other node types it spans (`more_node_types`, ADR-0075), as the form holds them. */
export const nodepoolTypes = (form: Record<string, unknown>): string[] =>
  (Array.isArray(form.nodepools) ? form.nodepools : [])
    .flatMap((p) => (isMap(p) ? [text(p.node_type), ...(Array.isArray(p.more_node_types) ? p.more_node_types.map(text) : [])] : []))
    .filter(Boolean);

/**
 * The node types the form works with: the MCE's as listed, and each node type
 * `named` (typed, or a flavor's preset) the list lacks, unless the hub listed
 * them. `null` (day1 did not list them) is an empty list.
 */
export function withTyped(listed: readonly NodeType[] | null, zones: MceZones | null | undefined, named: readonly string[]): NodeType[] {
  const known = [...(listed ?? [])];
  if (!takesTyped(zones)) return known;
  for (const name of new Set(named)) {
    if (typeable(name) && !known.some((t) => t.name === name)) known.push(typedNodeType(name, zones));
  }
  return known;
}

/** Why a zone was not checked on the MCE, in a few words: live status is off, or its hub could not be read. */
export function uncheckedWhy(zones: MceZones | null | undefined): string {
  if (zones?.unread === "status-off") return "live status is off";
  if (zones?.unread === "hub-unreadable") return "the MCE could not be read";
  return "the MCE's InfraEnvs were not read";
}

/** The InfraEnvs a request's nodepools name: each zone's of a logical nodepool, a physical one's own. */
function requestInfraEnvs(nodepools: unknown): string[] {
  if (!Array.isArray(nodepools)) return [];
  return nodepools.flatMap((pool) => {
    if (!isMap(pool)) return [];
    if (Array.isArray(pool.zones)) return pool.zones.map((z) => (isMap(z) ? text(z.infra_env) : "")).filter(Boolean);
    return text(pool.infra_env) ? [text(pool.infra_env)] : [];
  });
}

/**
 * The InfraEnvs a create would draw from that no hub was seen to have: the
 * review's warning (a NodePool on an InfraEnv the MCE lacks waits for Agents
 * forever). None when the hub listed the node types: they are its own.
 */
export function uncheckedInfraEnvs(nodepools: unknown, nodeTypes: readonly NodeType[] | null | undefined, zones: MceZones | null | undefined): string[] {
  if (!takesTyped(zones)) return [];
  const confirmed = new Set((nodeTypes ?? []).flatMap((t) => t.zones.filter((z) => z.confirmed).map((z) => z.infra_env)));
  return [...new Set(requestInfraEnvs(nodepools))].filter((name) => !confirmed.has(name));
}
