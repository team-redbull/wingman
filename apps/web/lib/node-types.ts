/**
 * Node types (ADR-0072): the kind of server a customer picks, an InfraEnv
 * without its zone. The platform's naming convention names an InfraEnv
 * `<flavor>-<size>-<zone>` (`r760-mtl-az1`); its node type is `r760-mtl`, and
 * the node type's InfraEnvs on an MCE are its zones. The zone may be absent
 * (workflows 037e7a8): `c300-mtl` is an unzoned InfraEnv, for servers that
 * can't be zoned, its own node type with no zone, one NodePool on it. A name
 * off the convention (`dell-r660-site1-128c-1024gb-5tb`) is its own node type,
 * in one unnamed zone. Day1 reads the zone from the InfraEnv's
 * `topology.kubernetes.io/zone` label where it reads the MCE
 * (`GET /mces/{mce}/node-types`); the name alone gives the rest.
 *
 * With `DAY1_ZONE_LABEL_SPLIT` and the hub read (ADR-0073), a node type off
 * the convention is `zone_label`: its zones are its one InfraEnv's Agents'
 * zone labels, every zone the same InfraEnv.
 *
 * The web's one parser of the convention (day1's is
 * `wingman_day1.domain.node_types`): Inventory Management's zone and size
 * filters read it too.
 */

import type { FleetNodeType, NodeType } from "@/types";

/** An InfraEnv's name under the platform's convention, `<flavor>-<size>[-<zone>]`. */
export interface InfraEnvName {
  /** With its variant letter: `c200n` (an extra NIC) is another node type than `c200`. */
  flavor: string;
  /** `mtl` (bare metal) or `kv<cpu>` (a KubeVirt VM of that many CPUs). */
  size: string;
  /** `null`: an unzoned InfraEnv (`c300-mtl`), for servers that can't be zoned. */
  zone: string | null;
}

/** The convention's grammar exactly, as the platform's workflows parse it: a flavor starts with a letter and carries its variant letter, a VM's vCPUs are positive, a zone is `az<n>` and may be left out. */
const CONVENTION = /^([a-z][0-9a-z]*)-(mtl|kv[1-9][0-9]*)(?:-(az[1-9][0-9]*))?$/;

/** A node type of the convention: an InfraEnv's name without its zone (`c200-kv2`, `c220-mtl`), an unzoned InfraEnv's name too. */
const NODE_TYPE = /^[a-z][0-9a-z]*-(mtl|kv[1-9][0-9]*)$/;

/** Whether `name` is a node type of the convention, which a cluster spreads over its MCE's zones (unless the MCE has an unzoned InfraEnv of that name). */
export const isNodeTypeName = (name: string): boolean => NODE_TYPE.test(name);

/** The convention's InfraEnv of a node type in a zone: `c200-kv2` in `az1` is `c200-kv2-az1`. */
export const infraEnvName = (nodeType: string, zone: string): string => `${nodeType}-${zone}`;

/** `c200-kv32-az2` as its flavor, size and zone (`c300-mtl`: no zone); `null` for a name off the convention (`dell-r660-site1-128c-1024gb-5tb`). */
export function parseInfraEnvName(name: string): InfraEnvName | null {
  const match = CONVENTION.exec(name);
  return match ? { flavor: match[1], size: match[2], zone: match[3] ?? null } : null;
}

/** Whether `name` is an unzoned InfraEnv of the convention (`c300-mtl`): servers that can't be zoned. */
export const isUnzoned = (name: string): boolean => parseInfraEnvName(name)?.zone === null;

/** The platform's create-vm refusal of an unzoned KubeVirt InfraEnv (`c300-kv32`), in its words; `null` for any other (day1's `kubevirt_zone_problem`). */
export function kubevirtZoneProblem(infraEnv: string): string | null {
  const parsed = parseInfraEnvName(infraEnv);
  if (!parsed || parsed.zone !== null || parsed.size === "mtl") return null;
  return `InfraEnv ${infraEnv} has no zone: a VM is made on one of its zone's KV clusters, so a KubeVirt InfraEnv must be \`<flavor>-kv<cpu>-<zone>\` (\`c200-kv32-az1\`)`;
}

/** Where an InfraEnv sits for a customer: its node type, and its zone (`null`: the name names none). */
export interface Placed {
  nodeType: string;
  zone: string | null;
}

/** `r760-mtl-az1` → `{nodeType: "r760-mtl", zone: "az1"}`; a name off the convention is its own node type. */
export function splitInfraEnv(name: string): Placed {
  const parsed = parseInfraEnvName(name);
  return parsed ? { nodeType: `${parsed.flavor}-${parsed.size}`, zone: parsed.zone } : { nodeType: name, zone: null };
}

/** The node type of an InfraEnv: `r760-mtl` for `r760-mtl-az1`, else the whole name. */
export const nodeTypeOf = (infraEnv: string): string => splitInfraEnv(infraEnv).nodeType;

/** `r760-mtl · az1`, or the node type alone when the zone is unnamed: an InfraEnv in a customer's words. */
export function placedLabel(infraEnv: string, zone: string | null = splitInfraEnv(infraEnv).zone): string {
  const { nodeType } = splitInfraEnv(infraEnv);
  return zone ? `${nodeType} · ${zone}` : nodeType;
}

/** The size in a customer's words, as the convention means it: `mtl` bare metal, `kv32` a VM of 32 vCPUs. */
export function sizeLabel(size: string): string {
  return size === "mtl" ? "bare metal" : `VM · ${size.slice(2)} vCPU`;
}

/**
 * A node type in a customer's words: `bare metal · az1 · az2`, `bare metal · no zone`
 * for an unzoned InfraEnv; its zones alone off the convention, if named, and
 * `zones by Agent label` when its Agents' zones split it.
 */
export function describeNodeType(type: NodeType): string | undefined {
  const parsed = type.zones.map((z) => parseInfraEnvName(z.infra_env)).find((p) => p !== null);
  const zones = type.zones.some((z) => z.zone || isUnzoned(z.infra_env)) ? type.zones.map((z) => zoneLabel(z.zone, z.infra_env)) : [];
  const parts = [...(parsed ? [sizeLabel(parsed.size)] : []), ...(type.zone_label ? ["zones by Agent label"] : []), ...zones];
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

/**
 * A fleet's node type in a customer's words, for the flavor editor's
 * suggestions: bare metal or a VM's vCPUs (off the convention: one InfraEnv),
 * where it is, and "from the day1 repo" when no MCE was read to list it.
 */
export function describeFleetNodeType(type: FleetNodeType): string {
  const size = NODE_TYPE.exec(type.name)?.[1];
  const where = type.mces.length === 1 ? type.mces[0] : `${type.mces.length} MCEs`;
  return [size ? sizeLabel(size) : "one InfraEnv, off the naming convention", where, ...(type.confirmed ? [] : ["from the day1 repo"])].join(" · ");
}

/** `az1`; "no zone" for an unzoned InfraEnv's (`infraEnv`, when given), else "one zone" for an unnamed one. */
export const zoneLabel = (zone: string | null, infraEnv?: string): string => zone ?? (infraEnv && isUnzoned(infraEnv) ? "no zone" : "one zone");

/** The node type `infraEnv` belongs to in `nodeTypes`, by its InfraEnvs (the hub's zones); else by its name. */
export function nodeTypeFor(infraEnv: string, nodeTypes: readonly NodeType[] | null | undefined): NodeType | null {
  const found = nodeTypes?.find((t) => t.zones.some((z) => z.infra_env === infraEnv));
  return found ?? nodeTypes?.find((t) => t.name === nodeTypeOf(infraEnv)) ?? null;
}

/**
 * The zone of `infraEnv`: the hub's, when `nodeTypes` lists it; else its name's.
 * An InfraEnv split by its Agents' zones (`zone_label`) is in several: none of them.
 */
export function zoneOf(infraEnv: string, nodeTypes?: readonly NodeType[] | null): string | null {
  const listed = nodeTypes?.filter((t) => !t.zone_label).flatMap((t) => t.zones).find((z) => z.infra_env === infraEnv);
  return listed ? listed.zone : splitInfraEnv(infraEnv).zone;
}

/** Every InfraEnv the node types name, once each, in their order. */
export const infraEnvsOf = (nodeTypes: readonly NodeType[]): string[] => [...new Set(nodeTypes.flatMap((t) => t.zones.map((z) => z.infra_env)))];
