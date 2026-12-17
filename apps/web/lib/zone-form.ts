/**
 * A logical nodepool on the create form (ADR-0072): the customer picks a node
 * type (`r760-mtl`) and sets each zone's replicas; behind it, day1 writes one
 * NodePool per zone of that node type on the MCE, every one with the
 * nodepool's config. The form keeps the pick in the nodepool as `node_type`
 * (a flavor may preset it) and each zone's replicas in `zone_replicas`, by
 * InfraEnv; a zone not set there starts at the nodepool's `replicas` (the
 * template's, or a flavor's from before 3.75.0: a flavor sets no replicas
 * since, and an old one's are only where each zone starts, never a lock).
 *
 * A nodepool is logical while the MCE's node types are listed and its
 * `node_type` is one of them with several zones; a node type in one zone is
 * one NodePool, sent as that zone's InfraEnv as before. Where day1 did not
 * read the MCE (live status off, or its hub unreadable), the list is the day1
 * repo's and a node type it lacks is added to it (`lib/node-type-choices.ts`,
 * ADR-0072's 2026-12-02 amendment): one of the convention spread over the
 * site's zones, any other name one NodePool on that name. A nodepool whose
 * flavor presets an InfraEnv (before node types) is one NodePool in that zone,
 * until the person spreads it over every zone. The
 * request sends a logical nodepool as `node_type` and
 * `zones: [{infra_env, replicas}]` for every zone, 0 included
 * (`wingman_day1.domain.zone_inputs`).
 *
 * A node type off the convention may be split by its Agents' zone labels
 * (ADR-0073, `DAY1_ZONE_LABEL_SPLIT`, with the hub read: `zone_label`): every
 * zone is the same InfraEnv, so a zone is keyed and named by
 * `<InfraEnv>-<zone>` ({@link zoneBase}), it is spread even in one zone, and
 * the request gives each zone's `zone` beside its InfraEnv.
 *
 * Where the MCE also has the node type's unzoned InfraEnv (`c300-mtl`, ADR-0072's
 * 2026-12-17 amendment), it is one more row, first, with no zone: the node
 * type is spread even with that row alone, and the request leaves it out
 * at 0 (no empty NodePool on it; day1 does the same).
 */

import { isUnzoned, kubevirtZoneProblem, nodeTypeOf, parseInfraEnvName, zoneLabel } from "@/lib/node-types";
import { ZONE_LABEL } from "@/lib/zone-labels";
import type { NodeType, NodeTypeZone } from "@/types";

export const NODE_TYPE = "node_type";
const ZONE_REPLICAS = "zone_replicas";

type Pool = Record<string, unknown>;
type NodeTypes = readonly NodeType[] | null | undefined;

const isMap = (value: unknown): value is Pool => typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** The form's nodepools, each a map (anything else as an empty one). */
export const formPools = (form: Record<string, unknown>): Pool[] =>
  Array.isArray(form.nodepools) ? form.nodepools.map((p) => (isMap(p) ? p : {})) : [];

/** `pool` without `keys`. */
const without = (pool: Pool, keys: readonly string[]): Pool => Object.fromEntries(Object.entries(pool).filter(([k]) => !keys.includes(k)));

/** `form` with nodepool `index` replaced by `pool`. */
export function withPool<T extends Record<string, unknown>>(form: T, index: number, pool: Pool): T {
  const pools = Array.isArray(form.nodepools) ? form.nodepools : [];
  return { ...form, nodepools: pools.map((p, i) => (i === index ? pool : p)) };
}

/** The nodepool's `node_type` as the MCE lists it; `null` when it names none the MCE has. */
export function listedType(pool: Pool, nodeTypes: NodeTypes): NodeType | null {
  const name = text(pool[NODE_TYPE]);
  return name && nodeTypes ? (nodeTypes.find((t) => t.name === name) ?? null) : null;
}

/** Whether a node type is spread over its zones: several of them, zones by Agent label (ADR-0073), or its unzoned InfraEnv's row. */
const isSpread = (type: NodeType): boolean => Boolean(type.zone_label) || type.zones.length > 1 || type.zones.some((z) => isUnzoned(z.infra_env));

/**
 * A zone's key on the form and its NodePool's name before the suffix: its
 * InfraEnv, or on a shared InfraEnv (`zone_label`) `<InfraEnv>-<zone>`.
 */
export function zoneBase(type: NodeType, zone: NodeTypeZone): string {
  return type.zone_label && zone.zone ? `${zone.infra_env}-${zone.zone}` : zone.infra_env;
}

/**
 * The node type a nodepool is spread over: its listed `node_type`, when that
 * has several zones or zones by Agent label; `null` for one NodePool (no list,
 * an InfraEnv of its own, or a node type in one zone, sent as that zone's InfraEnv).
 */
export function spreadType(pool: Pool, nodeTypes: NodeTypes): NodeType | null {
  const type = listedType(pool, nodeTypes);
  return type && isSpread(type) ? type : null;
}

/** A whole number of at least 0, from a number or its digits; `null` for anything else. */
function count(value: unknown): number | null {
  if (typeof value === "number") return Number.isInteger(value) && value >= 0 ? value : null;
  return typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : null;
}

/** What a zone's replicas hold, by its {@link zoneBase}: the zone's own, else the nodepool's starting number. */
export function zoneValue(pool: Pool, key: string): unknown {
  const zones = isMap(pool[ZONE_REPLICAS]) ? pool[ZONE_REPLICAS] : {};
  return zones[key] === undefined ? pool.replicas : zones[key];
}

/** The nodepool after a node type is picked: its zones start over; in one zone of its own InfraEnv, that InfraEnv is its own. */
export function chooseNodeType(pool: Pool, name: string | null, nodeTypes: NodeTypes): Pool {
  const type = nodeTypes?.find((t) => t.name === name);
  const zones = type?.zones ?? [];
  const one = zones.length === 1 && !type?.zone_label;
  const next: Pool = { ...pool, [NODE_TYPE]: name ?? "", infra_env: one ? zones[0].infra_env : "" };
  delete next[ZONE_REPLICAS];
  return next;
}

/** The nodepool with one zone's replicas set (as typed), by its {@link zoneBase}. */
export const setZoneReplicas = (pool: Pool, key: string, value: unknown): Pool => ({
  ...pool,
  [ZONE_REPLICAS]: { ...(isMap(pool[ZONE_REPLICAS]) ? pool[ZONE_REPLICAS] : {}), [key]: value },
});

/** A nodepool on one InfraEnv (a flavor's older preset) spread over every zone of its node type. */
export const spreadOverZones = (pool: Pool, nodeTypes: NodeTypes): Pool =>
  chooseNodeType(pool, nodeTypeOf(text(pool.infra_env)), nodeTypes);

/**
 * A nodepool's NodePools' names before the suffix: its listed node type's
 * zones' {@link zoneBase} (the zone's InfraEnv, `<InfraEnv>-<zone>` on a
 * shared one); `null` without one.
 */
export function zoneInfraEnvs(pool: Pool, nodeTypes: NodeTypes): string[] | null {
  const type = listedType(pool, nodeTypes);
  return type ? type.zones.map((z) => zoneBase(type, z)) : null;
}

/** Every zone's replicas as the request sends them; `null` for a zone not a whole number of at least 0. */
export function zoneCounts(pool: Pool, type: NodeType): (number | null)[] {
  return type.zones.map((z) => count(zoneValue(pool, zoneBase(type, z))));
}

/**
 * The request's nodepools from `vars` (`requestVariables`' output): a logical
 * one as its config with `node_type` and every zone's `{infra_env, replicas}`.
 * A node type in one zone is that zone's InfraEnv; any other nodepool loses
 * only the form's own keys.
 */
export function zonedRequest(vars: Record<string, unknown>, nodeTypes: NodeTypes): Record<string, unknown> {
  if (!Array.isArray(vars.nodepools)) return vars;
  const nodepools = vars.nodepools.map((raw) => {
    if (!isMap(raw)) return raw;
    const pool = without(raw, [NODE_TYPE, ZONE_REPLICAS]);
    const listed = listedType(raw, nodeTypes);
    if (listed && !isSpread(listed) && listed.zones.length === 1) return { ...pool, infra_env: listed.zones[0].infra_env };
    const type = spreadType(raw, nodeTypes);
    if (!type) return pool;
    const counts = zoneCounts(raw, type);
    const zones = type.zones
      .map((z, j) => ({ infra_env: z.infra_env, ...(type.zone_label ? { zone: z.zone } : {}), replicas: counts[j] }))
      .filter((z) => !(z.replicas === 0 && isUnzoned(z.infra_env)));
    return { ...without(pool, ["infra_env", "replicas"]), [NODE_TYPE]: type.name, zones };
  });
  return { ...vars, nodepools };
}

/** A nodepool's InfraEnv for the required check: its listed node type's first zone, when it has one. */
export function withZoneInfraEnvs(form: Record<string, unknown>, nodeTypes: NodeTypes): Record<string, unknown> {
  if (!Array.isArray(form.nodepools)) return form;
  return {
    ...form,
    nodepools: form.nodepools.map((p) => {
      const type = isMap(p) ? listedType(p, nodeTypes) : null;
      return type && isMap(p) ? { ...p, infra_env: type.zones[0]?.infra_env ?? "" } : p;
    }),
  };
}

/**
 * Why each nodepool's node type and zones stop the review, by index: a node
 * type this MCE does not have (a flavor's preset, say), an unzoned KubeVirt
 * InfraEnv (a flavor's older preset; create-vm makes no VM for it), a zone
 * label in its node labels that is not each zone's own, a zone's replicas
 * not a whole number, no replica in any zone.
 */
export function zoneProblems(form: Record<string, unknown>, nodeTypes: NodeTypes): Record<number, string> {
  const found: Record<number, string> = {};
  if (!nodeTypes) return found;
  formPools(form).forEach((pool, i) => {
    const name = text(pool[NODE_TYPE]);
    const listed = listedType(pool, nodeTypes);
    if (name && !listed) {
      found[i] = `This MCE has no node type ${name}: pick one it has`;
      return;
    }
    if (listed && listed.zones.length === 0) {
      found[i] = `No zone is known on this MCE for node type ${name}: type it with its zone, like ${name}-az1`;
      return;
    }
    const vm = listed ? null : kubevirtZoneProblem(text(pool.infra_env));
    if (vm) {
      found[i] = `${vm}: pick a node type`;
      return;
    }
    const label = zoneLabelProblem(pool, nodeTypes);
    if (label) {
      found[i] = label;
      return;
    }
    const type = spreadType(pool, nodeTypes);
    if (!type) return;
    const counts = zoneCounts(pool, type);
    const bad = type.zones.find((_, j) => counts[j] === null);
    if (bad) found[i] = `${zoneLabel(bad.zone, bad.infra_env)}: replicas are a whole number of at least 0`;
    else if (counts.every((c) => c === 0)) found[i] = "Every zone has 0 replicas: give one at least a replica";
  });
  return found;
}

/** Why the nodepool's node labels may not give the zone label: another value than a zone's own. */
function zoneLabelProblem(pool: Pool, nodeTypes: NodeTypes): string | null {
  const labels = isMap(pool.node_labels) ? pool.node_labels : {};
  if (!(ZONE_LABEL in labels)) return null;
  const type = listedType(pool, nodeTypes);
  const own = (env: string, zone: string | null) => (type?.zone_label ? zone : parseInfraEnvName(env)?.zone);
  const listed = type?.zones.map((z) => own(z.infra_env, z.zone)) ?? [];
  const zones = (type ? listed : [parseInfraEnvName(text(pool.infra_env))?.zone]).filter((z): z is string => Boolean(z));
  return zones.some((zone) => zone !== labels[ZONE_LABEL])
    ? `Leave ${ZONE_LABEL} out of its node labels: Wingman sets each zone's own (${zones.join(", ")})`
    : null;
}

/** The servers a logical nodepool needs, `<zone's InfraEnv>:<replicas>` per zone with any; `null` for one NodePool. */
export function zoneNeeds(pool: Pool): string[] | null {
  if (!Array.isArray(pool.zones)) return null;
  return pool.zones.flatMap((z) => {
    const zone = isMap(z) ? z : {};
    const replicas = count(zone.replicas);
    return typeof zone.infra_env === "string" && replicas !== null && replicas > 0 ? [`${zone.infra_env}:${replicas}`] : [];
  });
}
