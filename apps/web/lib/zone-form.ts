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
 * A logical nodepool may span node types (ADR-0075): beside `node_type`, the
 * form keeps the others in `more_node_types` (form-only), each with its rows
 * in `zone_replicas` (an added one's start at 0), and the request sends every
 * node type's zones in one `zones`. A row at 0 writes no NodePool (day1 drops
 * it); a nodepool may be at 0 in every row, the cluster needs one node at
 * least in all ({@link clusterZeroProblem}).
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
/** The node types a logical nodepool spans beside `node_type`, in order (ADR-0075). Never sent. */
const MORE_NODE_TYPES = "more_node_types";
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

/** The other node types of a nodepool (`more_node_types`), each once and never its `node_type`. */
export function moreNodeTypes(pool: Pool): string[] {
  const first = text(pool[NODE_TYPE]);
  const listed = Array.isArray(pool[MORE_NODE_TYPES]) ? pool[MORE_NODE_TYPES].map(text) : [];
  return [...new Set(listed)].filter((name) => name && name !== first);
}

/** The keys of the rows of `names` in `nodeTypes`. */
const keysOf = (names: readonly string[], nodeTypes: NodeTypes): string[] =>
  names.flatMap((name) => {
    const type = nodeTypes?.find((t) => t.name === name);
    return type ? type.zones.map((z) => zoneBase(type, z)) : [];
  });

/** The nodepool with only these other node types and their rows (`more` empty: none). */
function withMore(pool: Pool, more: readonly string[], keep: readonly string[]): Pool {
  const rows = isMap(pool[ZONE_REPLICAS]) ? pool[ZONE_REPLICAS] : {};
  const kept = Object.fromEntries(Object.entries(rows).filter(([key]) => keep.includes(key)));
  const next = without(pool, [MORE_NODE_TYPES, ZONE_REPLICAS]);
  if (Object.keys(kept).length > 0) next[ZONE_REPLICAS] = kept;
  if (more.length > 0) next[MORE_NODE_TYPES] = [...more];
  return next;
}

/** The nodepool after a node type is picked: its zones start over (its other node types' stay); in one zone of its own InfraEnv, that InfraEnv is its own. */
export function chooseNodeType(pool: Pool, name: string | null, nodeTypes: NodeTypes): Pool {
  const type = nodeTypes?.find((t) => t.name === name);
  const zones = type?.zones ?? [];
  const one = zones.length === 1 && !type?.zone_label;
  const more = moreNodeTypes(pool).filter((other) => other !== name);
  return withMore({ ...pool, [NODE_TYPE]: name ?? "", infra_env: one ? zones[0].infra_env : "" }, more, keysOf(more, nodeTypes));
}

/** The nodepool with another node type added (ADR-0075): its rows start at 0, so adding one adds no node. */
export function addNodeType(pool: Pool, name: string, nodeTypes: NodeTypes): Pool {
  if (!name || name === text(pool[NODE_TYPE]) || moreNodeTypes(pool).includes(name)) return pool;
  const zeros = Object.fromEntries(keysOf([name], nodeTypes).map((key) => [key, 0]));
  return {
    ...pool,
    [MORE_NODE_TYPES]: [...moreNodeTypes(pool), name],
    [ZONE_REPLICAS]: { ...(isMap(pool[ZONE_REPLICAS]) ? pool[ZONE_REPLICAS] : {}), ...zeros },
  };
}

/** The nodepool without one of its other node types, and that one's rows. */
export function removeNodeType(pool: Pool, name: string, nodeTypes: NodeTypes): Pool {
  const gone = keysOf([name], nodeTypes);
  const rows = isMap(pool[ZONE_REPLICAS]) ? Object.keys(pool[ZONE_REPLICAS]) : [];
  return withMore(pool, moreNodeTypes(pool).filter((other) => other !== name), rows.filter((key) => !gone.includes(key)));
}

/**
 * The node types whose rows the form shows, in order: its `node_type` when it
 * is spread over zones, alone; with other node types, every one the list has
 * (one in a single zone is one row). `null` for one NodePool on the plain
 * replicas input.
 */
export function rowTypes(pool: Pool, nodeTypes: NodeTypes): NodeType[] | null {
  const first = listedType(pool, nodeTypes);
  const more = moreNodeTypes(pool).map((name) => nodeTypes?.find((t) => t.name === name)).filter((t): t is NodeType => Boolean(t));
  if (more.length === 0) return first && isSpread(first) ? [first] : null;
  return [...(first ? [first] : []), ...more];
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
 * A nodepool's NodePools' names before the suffix: its listed node types'
 * zones' {@link zoneBase} (the zone's InfraEnv, `<InfraEnv>-<zone>` on a
 * shared one); `null` without one.
 */
export function zoneInfraEnvs(pool: Pool, nodeTypes: NodeTypes): string[] | null {
  const types = rowTypes(pool, nodeTypes) ?? [listedType(pool, nodeTypes)].filter((t): t is NodeType => t !== null);
  return types.length > 0 ? types.flatMap((type) => type.zones.map((z) => zoneBase(type, z))) : null;
}

/** Every zone's replicas as the request sends them; `null` for a zone not a whole number of at least 0. */
export function zoneCounts(pool: Pool, type: NodeType): (number | null)[] {
  return type.zones.map((z) => count(zoneValue(pool, zoneBase(type, z))));
}

/**
 * The request's nodepools from `vars` (`requestVariables`' output): a logical
 * one as its config with `node_type` (its first) and every zone of every node
 * type it spans, `{infra_env, replicas}`, 0 included (day1 writes no NodePool for it).
 * A node type in one zone is that zone's InfraEnv; any other nodepool loses
 * only the form's own keys.
 */
export function zonedRequest(vars: Record<string, unknown>, nodeTypes: NodeTypes): Record<string, unknown> {
  if (!Array.isArray(vars.nodepools)) return vars;
  const nodepools = vars.nodepools.map((raw) => {
    if (!isMap(raw)) return raw;
    const pool = without(raw, [NODE_TYPE, ZONE_REPLICAS, MORE_NODE_TYPES]);
    const types = rowTypes(raw, nodeTypes);
    const listed = listedType(raw, nodeTypes);
    if (!types) return listed && listed.zones.length === 1 ? { ...pool, infra_env: listed.zones[0].infra_env } : pool;
    const zones = types.flatMap((type) => {
      const counts = zoneCounts(raw, type);
      return type.zones
        .map((z, j) => ({ infra_env: z.infra_env, ...(type.zone_label ? { zone: z.zone } : {}), replicas: counts[j] }))
        .filter((z) => !(z.replicas === 0 && isUnzoned(z.infra_env))); // no NodePool on the unzoned InfraEnv at 0
    });
    return { ...without(pool, ["infra_env", "replicas"]), [NODE_TYPE]: listed?.name ?? types[0].name, zones };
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

/** Why a node type of the nodepool cannot be used here: the MCE lacks it, or knows no zone of it. */
function typeProblem(name: string, nodeTypes: readonly NodeType[]): string | null {
  const listed = nodeTypes.find((t) => t.name === name);
  if (!listed) return `This MCE has no node type ${name}: pick one it has`;
  if (listed.zones.length === 0) return `No zone is known on this MCE for node type ${name}: type it with its zone, like ${name}-az1`;
  return null;
}

/** Why one of the nodepool's rows is not a count: the first such row's zone, with its node type when it spans several. */
function countProblem(pool: Pool, types: readonly NodeType[]): string | null {
  for (const type of types) {
    const counts = zoneCounts(pool, type);
    const bad = type.zones.find((_, j) => counts[j] === null);
    if (bad) return `${types.length > 1 ? `${type.name} · ` : ""}${zoneLabel(bad.zone, bad.infra_env)}: replicas are a whole number of at least 0`;
  }
  return null;
}

/**
 * Why each nodepool's node types and zones stop the review, by index: a node
 * type this MCE does not have (a flavor's preset, say), an unzoned KubeVirt
 * InfraEnv (a flavor's older preset; create-vm makes no VM for it), a zone
 * label in its node labels that is not each zone's own, a zone's replicas
 * not a whole number. A nodepool at 0 in every row is fine (it writes no
 * NodePool, ADR-0075); the cluster as a whole needs one node ({@link clusterZeroProblem}).
 */
export function zoneProblems(form: Record<string, unknown>, nodeTypes: NodeTypes): Record<number, string> {
  const found: Record<number, string> = {};
  if (!nodeTypes) return found;
  formPools(form).forEach((pool, i) => {
    const names = [text(pool[NODE_TYPE]), ...moreNodeTypes(pool)].filter(Boolean);
    const vm = listedType(pool, nodeTypes) ? null : kubevirtZoneProblem(text(pool.infra_env));
    const problem =
      names.map((name) => typeProblem(name, nodeTypes)).find((p) => p !== null) ??
      (vm ? `${vm}: pick a node type` : null) ??
      zoneLabelProblem(pool, nodeTypes) ??
      countProblem(pool, rowTypes(pool, nodeTypes) ?? []);
    if (problem) found[i] = problem;
  });
  return found;
}

/** A nodepool's nodes in all: its rows', or its replicas on one NodePool; `null` while one is not a count. */
function poolTotal(pool: Pool, nodeTypes: NodeTypes): number | null {
  const types = rowTypes(pool, nodeTypes);
  if (!types) return pool.replicas === undefined ? null : count(pool.replicas);
  const counts = types.flatMap((type) => zoneCounts(pool, type));
  return counts.some((c) => c === null) ? null : counts.reduce<number>((sum, c) => sum + (c ?? 0), 0);
}

/**
 * Why the cluster cannot be created as its rows stand: every nodepool at 0
 * nodes (each would write no NodePool, ADR-0075). `null` while a count is
 * not a number yet, or one nodepool has a node.
 */
export function clusterZeroProblem(form: Record<string, unknown>, nodeTypes: NodeTypes): string | null {
  const pools = formPools(form);
  if (!nodeTypes || pools.length === 0) return null;
  const totals = pools.map((pool) => poolTotal(pool, nodeTypes));
  return totals.every((t) => t === 0) ? "Every nodepool is at 0 nodes: the cluster needs one node at least" : null;
}

/** Why the nodepool's node labels may not give the zone label: another value than a zone's own. */
function zoneLabelProblem(pool: Pool, nodeTypes: NodeTypes): string | null {
  const labels = isMap(pool.node_labels) ? pool.node_labels : {};
  if (!(ZONE_LABEL in labels)) return null;
  const types = rowTypes(pool, nodeTypes) ?? [listedType(pool, nodeTypes)].filter((t): t is NodeType => t !== null);
  const own = (type: NodeType, env: string, zone: string | null) => (type.zone_label ? zone : parseInfraEnvName(env)?.zone);
  const listed = types.flatMap((type) => type.zones.map((z) => own(type, z.infra_env, z.zone)));
  const zones = (types.length > 0 ? listed : [parseInfraEnvName(text(pool.infra_env))?.zone]).filter((z): z is string => Boolean(z));
  return zones.some((zone) => zone !== labels[ZONE_LABEL])
    ? `Leave ${ZONE_LABEL} out of its node labels: Wingman sets each zone's own (${[...new Set(zones)].join(", ")})`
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
