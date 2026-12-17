/**
 * The flavor editor's model: the draft a person edits, the document a save
 * sends, day1's checks mirrored for instant feedback, and the cluster-file
 * preview request (day1's problems at their fields: `problem-routing.ts`). The contract is
 * docs/notes/2026-11-08-flavors-v2-api-changes.md (§2-§6, §9); the decisions
 * are ADR-0026 (a lock is a fixed value), ADR-0027 (machine configs and the
 * nodepool defaults), ADR-0028 (owners are numbers), ADR-0029 (the configs
 * rule), ADR-0061 (tuning profiles, `tuning-model.ts`) and ADR-0063 (image
 * mirrors, `lib/image-mirrors.ts`). Day1 is the authority: these checks only answer sooner.
 *
 * A flavor names its nodepools' node type, never their replicas (ADR-0040's
 * 2026-12-03 amendment): how big a cluster is is each cluster's, per zone at
 * create. A flavor saved before 3.75.0 may still carry them (a preset, a lock,
 * the `nodepool_ratio`); the draft leaves them out (`legacyReplicas` says what
 * there was), so the next save drops them.
 *
 * Every value lives in `spec.day1.values` (presets and locked values alike);
 * a path in `locked_paths` makes its value fixed. The draft keeps `values`
 * as loaded and changes only what the person edits, so keys the editor does
 * not show survive a save.
 */

import {
  NETWORK_CONFIG,
  asEntries,
  cleanEntry,
  entryProblems,
  isNetworkEntry,
  withHardware,
} from "@/lib/machine-configs";
import { specDocument } from "@/lib/specs";
import { MIRROR_INPUTS, isMirrorInput, mirrorLabel, mirrorValueText } from "@/lib/image-mirrors";
import { isMapping, sameValues, type Values } from "@/lib/values";
import { TUNING, TUNING_RULE, showTuning, tuningNames } from "@/lib/tuning-profiles";
import type { ClusterSpec, ConfigEntry, MachineConfigs, SpecAddon, TemplateField } from "@/types";
import { problemSubject } from "./problem-routing";

// ── What can be locked (§6, §9) ─────────────────────────────────────────────

export const OWNERS = [
  { path: "owner_merkaz", label: "Merkaz" },
  { path: "owner_anaf", label: "Anaf" },
  { path: "owner_mador", label: "Mador" },
] as const;

export const PLATFORM = "platform";
/** The one rule: every nodepool has exactly these configs (ADR-0029). */
export const CONFIGS_RULE = "nodepools[*].configs";

export type NodepoolKey = "configs" | "node_labels" | "scale_down_policy";
const NODEPOOL_LOCKABLE: readonly NodepoolKey[] = ["configs", "node_labels", "scale_down_policy"];
const TOP_LOCKABLE: readonly string[] = [...OWNERS.map((o) => o.path), PLATFORM, ...MIRROR_INPUTS];
const POSITIONAL = /^nodepools\[(0|[1-9]\d{0,2})\]\.(configs|node_labels|scale_down_policy)$/;
/** A nodepool's replicas: each cluster's, set per zone at create; never a flavor's preset or lock. */
const REPLICAS = "replicas";
const REPLICAS_LOCK = /^nodepools\[\d+\]\.replicas$/;
const POSITIONAL_CONFIGS = /^nodepools\[(0|[1-9]\d{0,2})\]\.configs$/;

/** The inputs day1 sets for each cluster at create: never preset or locked here. */
export const PER_CLUSTER = new Set(["cluster_name", "site", "site_name", "mce", "mce_name", "openshift_release_version"]);
/** Top-level inputs the editor shows in their own places. */
const MODELED_TOP = new Set([...TOP_LOCKABLE, "nodepools"]);

export const nodepoolPath = (index: number, key: string) => `nodepools[${index}].${key}`;

export function isLockable(path: string): boolean {
  return TOP_LOCKABLE.includes(path) || POSITIONAL.test(path) || path === CONFIGS_RULE || path === TUNING_RULE;
}

// ── The draft ───────────────────────────────────────────────────────────────

export interface FlavorDraft {
  name: string;
  version: string;
  description: string;
  /** `spec.day1.values`: presets and locked values. */
  values: Values;
  /** `spec.day1.locked_paths`, in the order they were added. */
  locked: string[];
  /** `spec.day1.structure`; `nodepools` holds one placeholder per nodepool. */
  structure: Values;
  addons: SpecAddon[];
  /** One stable key per nodepool, for the page only (never saved). */
  keys: number[];
}

export type ConfigsMode = "each" | "rule";

export const clone = <T,>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T));

export function poolList(values: Values): Values[] {
  return Array.isArray(values.nodepools) ? values.nodepools.map((p) => (isMapping(p) ? p : {})) : [];
}

/** A new flavor: one nodepool, its configs prefilled from the nodepool defaults. */
export function newDraft(defaults: ConfigEntry[]): FlavorDraft {
  return {
    name: "",
    version: "1.0.0",
    description: "",
    values: defaults.length > 0 ? { nodepools: [{ configs: defaults.map(cleanEntry) }] } : {},
    locked: [],
    structure: { nodepools: [{}] },
    addons: [],
    keys: [0],
  };
}

/** `values` and `locked` without a nodepool's replicas or a lock on them: what a flavor no longer sets. */
function withoutReplicas(values: Values, locked: readonly string[]): { values: Values; locked: string[] } {
  const kept = locked.filter((path) => !REPLICAS_LOCK.test(path));
  if (!Array.isArray(values.nodepools)) return { values, locked: kept };
  const pools = values.nodepools.map((pool) => {
    if (!isMapping(pool) || !(REPLICAS in pool)) return pool;
    const rest = { ...pool };
    delete rest[REPLICAS];
    return rest;
  });
  return { values: normalizePools({ ...values, nodepools: pools }, pools.length), locked: kept };
}

/**
 * A loaded flavor as a draft. Owners stored as numbers become their digits
 * (day1 refuses a number, §4); a values list longer than the structure's
 * gets placeholders, so every nodepool the flavor sets shows. Its replicas
 * are left out (a flavor no longer sets them), unless `asStored` (the saved
 * side of the review's diff).
 */
export function draftFromSpec(spec: ClusterSpec, { asStored = false }: { asStored?: boolean } = {}): FlavorDraft {
  const day1 = spec.spec.day1;
  const loaded = clone(day1.values ?? {});
  const locks = day1.locked_paths ?? [];
  const kept = asStored ? { values: loaded, locked: [...locks] } : withoutReplicas(loaded, locks);
  const values = kept.values;
  for (const { path } of OWNERS) {
    if (typeof values[path] === "number") values[path] = String(values[path]);
  }
  const structure = clone(day1.structure ?? {});
  const placeholders = Array.isArray(structure.nodepools) ? structure.nodepools : null;
  const valueCount = poolList(values).length;
  if (valueCount > (placeholders?.length ?? 0)) {
    structure.nodepools = [...(placeholders ?? []), ...Array.from({ length: valueCount - (placeholders?.length ?? 0) }, () => ({}))];
  }
  return {
    name: spec.metadata.name,
    version: spec.metadata.version,
    description: spec.metadata.description ?? "",
    values,
    locked: kept.locked,
    structure,
    addons: clone(spec.spec.day2.addons ?? []),
    keys: Array.from({ length: Array.isArray(structure.nodepools) ? structure.nodepools.length : 0 }, (_, i) => i),
  };
}

/** What a flavor saved before 3.75.0 still sets of its nodepools' size; a save drops all of it. */
export interface LegacyReplicas {
  /** Each nodepool's preset replicas, by position (`null`: none); empty when no nodepool sets any. */
  presets: (number | string | null)[];
  /** The positions whose replicas are locked. */
  locked: number[];
  /** `nodepool_ratio`; empty: none. */
  ratio: number[];
}

/** The replicas a loaded flavor still sets (a preset, a lock, a ratio); `null` when none, or no flavor. */
export function legacyReplicas(spec: ClusterSpec | null | undefined): LegacyReplicas | null {
  if (!spec) return null;
  const day1 = spec.spec.day1;
  const presets = poolList(day1.values ?? {}).map((pool) => {
    const value = pool[REPLICAS];
    return typeof value === "number" || typeof value === "string" ? value : null;
  });
  const locked = (day1.locked_paths ?? []).filter((path) => REPLICAS_LOCK.test(path)).map((path) => Number(/\d+/.exec(path)?.[0]));
  const ratio = day1.nodepool_ratio ?? [];
  const set = presets.some((value) => value !== null) ? presets : [];
  return set.length > 0 || locked.length > 0 || ratio.length > 0 ? { presets: set, locked, ratio } : null;
}

/** `nodepool 1 at 3, locked; nodepool 2 at 6; ratio 1:2`: what `legacy` sets, in a few words. */
export function legacyReplicasText(legacy: LegacyReplicas): string {
  const count = Math.max(legacy.presets.length, ...legacy.locked.map((i) => i + 1), 0);
  const pools = Array.from({ length: count }, (_, i) => {
    const value = legacy.presets[i] ?? null;
    const locked = legacy.locked.includes(i) ? ", locked" : "";
    return value !== null ? `nodepool ${i + 1} at ${value}${locked}` : locked ? `nodepool ${i + 1} locked` : null;
  }).filter((part): part is string => part !== null);
  const ratio = legacy.ratio.length > 0 ? [`ratio ${legacy.ratio.join(":")}`] : [];
  return [...pools, ...ratio].join("; ");
}

export function nodepoolCount(draft: FlavorDraft): number {
  return Array.isArray(draft.structure.nodepools) ? draft.structure.nodepools.length : 0;
}

export function nodepoolValues(draft: FlavorDraft, index: number): Values {
  return poolList(draft.values)[index] ?? {};
}

export function configsMode(draft: FlavorDraft): ConfigsMode {
  return draft.locked.includes(CONFIGS_RULE) ? "rule" : "each";
}

export const isLocked = (draft: FlavorDraft, path: string) => draft.locked.includes(path);

/** `values.nodepools` as `count` mappings, or gone when none of them sets anything. */
function normalizePools(values: Values, count: number): Values {
  if (!Array.isArray(values.nodepools)) return values;
  const list = poolList(values);
  const pools = Array.from({ length: count }, (_, i) => list[i] ?? {});
  if (pools.every((p) => Object.keys(p).length === 0)) {
    const rest = { ...values };
    delete rest.nodepools;
    return rest;
  }
  return { ...values, nodepools: pools };
}

export function setTopValue(draft: FlavorDraft, key: string, value: unknown): FlavorDraft {
  const values = { ...draft.values };
  if (value === undefined) delete values[key];
  else values[key] = value;
  return { ...draft, values };
}

export function setNodepoolValue(draft: FlavorDraft, index: number, key: string, value: unknown): FlavorDraft {
  const count = nodepoolCount(draft);
  const list = poolList(draft.values);
  const pools = Array.from({ length: count }, (_, i) => ({ ...(list[i] ?? {}) }));
  if (value === undefined) delete pools[index][key];
  else pools[index][key] = value;
  return { ...draft, values: normalizePools({ ...draft.values, nodepools: pools }, count) };
}

/** Lock or unlock `path`. A locked list or map with nothing in it is locked empty, which is a value. */
export function setLocked(draft: FlavorDraft, path: string, locked: boolean): FlavorDraft {
  const has = draft.locked.includes(path);
  if (locked === has) return draft;
  let next: FlavorDraft = { ...draft, locked: locked ? [...draft.locked, path] : draft.locked.filter((p) => p !== path) };
  const match = /^nodepools\[(\d+)\]\.(configs|node_labels)$/.exec(path);
  if (match) {
    const index = Number(match[1]);
    const key = match[2];
    const current = nodepoolValues(next, index)[key];
    const empty = key === "configs" ? [] : {};
    if (locked && current === undefined) next = setNodepoolValue(next, index, key, empty);
    if (!locked && sameValues(current, empty)) next = setNodepoolValue(next, index, key, undefined);
  }
  return next;
}

export function removeLock(draft: FlavorDraft, path: string): FlavorDraft {
  return { ...draft, locked: draft.locked.filter((p) => p !== path) };
}

// ── Machine configs (ADR-0027, ADR-0029) ────────────────────────────────────

/** The hardware of a list's network entry, if it has one. */
export function hardwareOf(entries: ConfigEntry[]): string | null {
  return entries.find(isNetworkEntry)?.hardware ?? null;
}

export function poolConfigs(draft: FlavorDraft, index: number): ConfigEntry[] {
  return asEntries(nodepoolValues(draft, index).configs);
}

/** The rule's list: the first nodepool's configs, with `nm-conf` left to each nodepool. */
export function ruleEntries(draft: FlavorDraft): ConfigEntry[] {
  return poolConfigs(draft, 0).map((e) => (isNetworkEntry(e) ? { name: NETWORK_CONFIG, hardware: null } : { name: e.name }));
}

/** Every nodepool gets `shared`, each keeping its own network hardware. */
export function setRuleEntries(draft: FlavorDraft, shared: ConfigEntry[]): FlavorDraft {
  let next = draft;
  for (let i = 0; i < nodepoolCount(draft); i++) {
    const hardware = hardwareOf(poolConfigs(draft, i));
    const configs = shared.map((e) => (isNetworkEntry(e) ? { name: NETWORK_CONFIG, hardware } : { name: e.name }));
    next = setNodepoolValue(next, i, "configs", configs);
  }
  return next;
}

/** Under the rule, one nodepool's network hardware (a preset, ADR-0029). */
export function setPoolHardware(draft: FlavorDraft, index: number, hardware: string | null): FlavorDraft {
  const configs = poolConfigs(draft, index).map((e) => (isNetworkEntry(e) ? { name: NETWORK_CONFIG, hardware } : e));
  return setNodepoolValue(draft, index, "configs", configs);
}

/**
 * Switch between configs per nodepool and the rule. The rule starts from the
 * first nodepool's configs (or the defaults), lists `nm-conf` once, and
 * replaces any positional configs lock; leaving it keeps each nodepool's
 * configs as its own preset.
 */
export function setConfigsMode(
  draft: FlavorDraft,
  mode: ConfigsMode,
  defaults: ConfigEntry[],
  hardware: string | null = hardwareOf(defaults)
): FlavorDraft {
  if (configsMode(draft) === mode) return draft;
  if (mode === "each") return removeLock(draft, CONFIGS_RULE);
  let next = nodepoolCount(draft) === 0 ? addNodepool(draft, defaults, hardware) : draft;
  const first = poolConfigs(next, 0);
  const base = first.length > 0 ? first : defaults;
  const statics = base.filter((e) => !isNetworkEntry(e)).map((e) => ({ name: e.name }));
  const shared: ConfigEntry[] = [{ name: NETWORK_CONFIG, hardware: null }, ...statics];
  next = { ...next, locked: [...next.locked.filter((p) => !POSITIONAL_CONFIGS.test(p)), CONFIGS_RULE] };
  next = setRuleEntries(next, shared);
  // A nodepool with no network hardware yet starts at the default (generic, when mc-files/ has it)
  if (hardware) {
    for (let i = 0; i < nodepoolCount(next); i++) {
      if (!hardwareOf(poolConfigs(next, i))) next = setPoolHardware(next, i, hardware);
    }
  }
  return next;
}

// ── Nodepools ───────────────────────────────────────────────────────────────

/**
 * A new nodepool: the rule's configs under the rule (its network hardware at
 * `hardware`, the default), else a copy of the defaults.
 */
export function addNodepool(
  draft: FlavorDraft,
  defaults: ConfigEntry[],
  hardware: string | null = hardwareOf(defaults)
): FlavorDraft {
  const index = nodepoolCount(draft);
  const placeholders = Array.isArray(draft.structure.nodepools) ? draft.structure.nodepools : [];
  let next: FlavorDraft = {
    ...draft,
    structure: { ...draft.structure, nodepools: [...placeholders, {}] },
    keys: [...draft.keys, Math.max(-1, ...draft.keys) + 1],
  };
  const configs = configsMode(draft) === "rule" ? withHardware(ruleEntries(draft), hardware) : defaults.map(cleanEntry);
  if (configs.length > 0) next = setNodepoolValue(next, index, "configs", configs);
  return next;
}

/** Remove one nodepool; locks on later positions move down with their nodepool. */
export function removeNodepool(draft: FlavorDraft, index: number): FlavorDraft {
  const placeholders = Array.isArray(draft.structure.nodepools) ? draft.structure.nodepools : [];
  const count = Math.max(0, placeholders.length - 1);
  let values = draft.values;
  if (Array.isArray(values.nodepools)) {
    values = normalizePools({ ...values, nodepools: poolList(values).filter((_, i) => i !== index) }, count);
  }
  const locked = draft.locked.flatMap((path) => {
    const match = /^nodepools\[(\d+)\](\..*)$/.exec(path);
    if (!match) return [path];
    const at = Number(match[1]);
    if (at === index) return [];
    return [at > index ? `nodepools[${at - 1}]${match[2]}` : path];
  });
  return {
    ...draft,
    values,
    locked,
    structure: { ...draft.structure, nodepools: placeholders.filter((_, i) => i !== index) },
    keys: draft.keys.filter((_, i) => i !== index),
  };
}

// ── Other template inputs (presets only) ────────────────────────────────────

export interface OtherInput {
  name: string;
  type: TemplateField["type"];
  example?: string;
  /** Not in the template's inputs: a value the flavor keeps, which the template does not read. */
  unread: boolean;
}

/** Top-level inputs besides owners, platform and nodepools: the schema's, and any the flavor sets. */
export function otherTopInputs(schema: TemplateField[], values: Values): OtherInput[] {
  const fromSchema = schema
    .filter((f) => !MODELED_TOP.has(f.name) && !PER_CLUSTER.has(f.name))
    .map((f) => ({ name: f.name, type: f.type, example: f.example, unread: false }));
  const known = new Set(schema.map((f) => f.name));
  const extra = Object.keys(values)
    .filter((k) => !MODELED_TOP.has(k) && !known.has(k) && !["cluster_name", "site", "site_name", "mce", "mce_name"].includes(k))
    .map((k) => ({ name: k, type: typeOf(values[k]), unread: k !== "openshift_release_version" }));
  const release = values.openshift_release_version !== undefined && known.has("openshift_release_version")
    ? [{ name: "openshift_release_version", type: "string" as const, unread: false }]
    : [];
  return [...fromSchema, ...release, ...extra];
}

/**
 * A nodepool's inputs besides its node type, configs, node labels,
 * scale-down policy and tuning; its InfraEnv only when preset (ADR-0072).
 * Never its replicas: each cluster's (ADR-0040's 2026-12-03 amendment).
 */
export function otherPoolInputs(schema: TemplateField[], pool: Values): OtherInput[] {
  const fields = schema.find((f) => f.name === "nodepools")?.fields ?? [];
  const lockable = new Set<string>([...NODEPOOL_LOCKABLE, TUNING, "node_type", REPLICAS, "name_suffix"]); // the name: its own field (ADR-0075)
  const fromSchema = fields
    .filter((f) => !lockable.has(f.name) && (f.name !== "infra_env" || pool.infra_env !== undefined))
    .map((f) => ({ name: f.name, type: f.type, example: f.example, unread: false }));
  const known = new Set(fields.map((f) => f.name));
  const extra = Object.keys(pool)
    .filter((k) => !lockable.has(k) && !known.has(k))
    .map((k) => ({ name: k, type: typeOf(pool[k]), unread: fields.length > 0 }));
  return [...fromSchema, ...extra];
}

function typeOf(value: unknown): TemplateField["type"] {
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "number") return "integer";
  if (Array.isArray(value)) return "list";
  if (isMapping(value)) return "object";
  return "string";
}

// ── The document ────────────────────────────────────────────────────────────

/**
 * The document a save sends. An edit starts from the loaded document
 * (`specDocument`: legacy `variables` and labels kept, the read's extras
 * dropped); the name of a loaded flavor never changes. It sets no replicas:
 * no nodepool's, no lock on them and no `nodepool_ratio` (ADR-0040's
 * 2026-12-03 amendment), unless `asStored` (the saved side of the review's
 * diff, from `draftFromSpec(spec, { asStored: true })`).
 */
export function buildDocument(draft: FlavorDraft, loaded: ClusterSpec | null, { asStored = false }: { asStored?: boolean } = {}): ClusterSpec {
  const base: ClusterSpec = loaded
    ? specDocument(loaded)
    : {
        apiVersion: "wingman.io/v1",
        kind: "ClusterSpec",
        metadata: { name: "", description: "", version: "", labels: {} },
        spec: { day1: { variables: [], structure: {}, locked_paths: [], template: "", values: {} }, day2: { addons: [] } },
      };
  // A flavor no longer sets replicas: the next save drops a stored ratio, a preset and a lock
  const day1 = { ...base.spec.day1 };
  if (!asStored) delete day1.nodepool_ratio;
  const kept = asStored ? { values: draft.values, locked: draft.locked } : withoutReplicas(draft.values, draft.locked);
  return {
    ...base,
    metadata: {
      ...base.metadata,
      name: loaded ? loaded.metadata.name : draft.name.trim(),
      version: draft.version.trim(),
      description: draft.description.trim(),
    },
    spec: {
      day1: {
        ...day1,
        structure: draft.structure,
        locked_paths: kept.locked,
        template: "",
        values: kept.values,
      },
      day2: { addons: draft.addons },
    },
  };
}

/** The document as the file stores it: the shared template is never in it. */
export function storedForm(spec: ClusterSpec): unknown {
  const day1: Partial<ClusterSpec["spec"]["day1"]> = { ...spec.spec.day1 };
  delete day1.template;
  return { ...spec, spec: { ...spec.spec, day1 } };
}

// ── Checks (day1's, for instant feedback) ───────────────────────────────────

const OWNER = /^[0-9]{1,10}$/;
const OWNER_HINT = "A number of 1 to 10 digits, like 1234";
const LOCK_NEEDS_VALUE = "A locked value needs a value: set one, or make it a preset";

export interface Issue {
  path: string;
  message: string;
  /** For a config list: the entry it is about, which the list editor shows itself. */
  entry?: number;
}

/**
 * Every problem the draft has that day1 would refuse at save, at the path
 * of the field it belongs to. Config entries are checked by the config list
 * editor where they are shown; they are counted here, at their list's path.
 */
export function draftIssues(
  draft: FlavorDraft,
  catalog: MachineConfigs | undefined,
  checks: { name?: (name: string) => string | null; version: (version: string) => string | null }
): Issue[] {
  const issues: Issue[] = [];
  const add = (path: string, message: string | null, entry?: number) => message && issues.push({ path, message, entry });
  if (checks.name) add("metadata.name", checks.name(draft.name.trim()));
  add("metadata.version", checks.version(draft.version.trim()));

  for (const { path } of OWNERS) {
    const value = draft.values[path];
    if (value === undefined || value === "") {
      if (isLocked(draft, path)) add(path, LOCK_NEEDS_VALUE);
    } else if (typeof value !== "string" || !OWNER.test(value)) add(path, OWNER_HINT);
  }
  const platform = draft.values[PLATFORM];
  if (isLocked(draft, PLATFORM) && (platform === undefined || platform === "")) add(PLATFORM, LOCK_NEEDS_VALUE);

  const rule = configsMode(draft) === "rule";
  for (let i = 0; i < nodepoolCount(draft); i++) {
    const pool = nodepoolValues(draft, i);
    const configs = nodepoolPath(i, "configs");
    const entries = asEntries(pool.configs);
    if (rule) {
      const hardware = hardwareOf(entries);
      if (!hardware) add(configs, "Choose this nodepool's network hardware");
      else if (catalog && !catalog.hardware_types.some((h) => h.name === hardware)) add(configs, `No hardware type '${hardware}'`);
    } else {
      entryProblems(entries, catalog).forEach((problems, j) =>
        problems.forEach((p) => add(configs, `Config ${j + 1}: ${p}`, j))
      );
    }
  }
  if (rule) {
    const shared = ruleEntries(draft);
    const networks = shared.filter(isNetworkEntry).length;
    if (networks !== 1) {
      add(CONFIGS_RULE, `List ${NETWORK_CONFIG} exactly once: every nodepool needs its own network config`);
    }
    entryProblems(shared, catalog, { hardwareRequired: false }).forEach((problems, j) =>
      problems.forEach((p) => add(CONFIGS_RULE, `Config ${j + 1}: ${p}`, j))
    );
  }
  return issues;
}

// ── What every cluster gets (the review's summary) ──────────────────────────

export interface ValueLine {
  path: string;
  label: string;
  value: string;
}

export function pathLabel(path: string): string {
  if (path === CONFIGS_RULE) return "Every nodepool · Machine configs";
  if (path === TUNING_RULE) return "Every nodepool · Tuning profiles";
  if (isMirrorInput(path)) return mirrorLabel(path);
  const owner = OWNERS.find((o) => o.path === path);
  if (owner) return `Owner · ${owner.label}`;
  const pool = /^nodepools\[(\d+)\]\.(.+)$/.exec(path);
  if (pool) return `Nodepool ${Number(pool[1]) + 1} · ${inputLabel(pool[2])}`;
  return inputLabel(path);
}

const INPUT_LABELS: Record<string, string> = { configs: "Machine configs", [TUNING]: "Tuning profiles", additional_infra_envs: "Also draws from", scale_down_policy: "Scale-down policy", name_suffix: "Name" };
/** `node_labels` → `Node labels`. */
export function inputLabel(name: string): string {
  if (name in INPUT_LABELS) return INPUT_LABELS[name];
  const words = name.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function showValue(value: unknown): string {
  if (value === undefined || value === null) return "—";
  if (Array.isArray(value)) {
    const entries = asEntries(value);
    if (entries.length === value.length && entries.length > 0) {
      return entries.map((e) => (isNetworkEntry(e) ? `${NETWORK_CONFIG}${e.hardware ? ` (${e.hardware})` : ""}` : e.name)).join(", ");
    }
    return value.length === 0 ? "none" : JSON.stringify(value);
  }
  if (isMapping(value)) {
    const keys = Object.entries(value);
    return keys.length === 0 ? "none" : keys.map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`).join(", ");
  }
  return String(value);
}

/** Locked and preset values, each as one line, in the order the page shows them. */
export function valueLines(draft: FlavorDraft): { locked: ValueLine[]; presets: ValueLine[] } {
  const locked: ValueLine[] = [];
  const presets: ValueLine[] = [];
  const put = (path: string, value: unknown, label = pathLabel(path)) =>
    (isLocked(draft, path) ? locked : presets).push({ path, label, value: showValue(value) });
  const rule = configsMode(draft) === "rule";
  for (const [key, value] of Object.entries(draft.values)) {
    if (key === "nodepools" || value === undefined) continue;
    put(key, isMirrorInput(key) ? mirrorValueText(key, value) : value);
  }
  if (rule) {
    locked.push({
      path: CONFIGS_RULE,
      label: pathLabel(CONFIGS_RULE),
      value: ruleEntries(draft).map((e) => (isNetworkEntry(e) ? `${NETWORK_CONFIG} (each nodepool's hardware)` : e.name)).join(", "),
    });
  }
  const tuningRule = draft.locked.includes(TUNING_RULE);
  if (tuningRule) {
    locked.push({ path: TUNING_RULE, label: pathLabel(TUNING_RULE), value: showTuning(tuningNames(nodepoolValues(draft, 0)[TUNING])) });
  }
  for (let i = 0; i < nodepoolCount(draft); i++) {
    for (const [key, value] of Object.entries(nodepoolValues(draft, i))) {
      const path = nodepoolPath(i, key);
      if (rule && key === "configs") {
        presets.push({ path, label: `Nodepool ${i + 1} · Network hardware`, value: hardwareOf(asEntries(value)) ?? "—" });
      } else if (key === TUNING) {
        if (!tuningRule) put(path, showTuning(tuningNames(value)));
      } else put(path, value);
    }
  }
  return { locked, presets };
}

// ── Saved locks a create does not enforce ───────────────────────────────────

/**
 * Why a saved lock on `path` is not enforced: it is in `locked_paths` but
 * not in `enforced_locks` (a flavor without the field enforces them all).
 * The reason is the flavor's warning about it; `undefined` when it is
 * enforced, or not a saved lock.
 */
export function lockNotEnforced(
  saved: { spec: ClusterSpec["spec"]; enforced_locks?: string[]; warnings?: string[] } | null | undefined,
  path: string
): string | undefined {
  const locked = saved?.spec.day1.locked_paths ?? [];
  if (!saved || !locked.includes(path)) return undefined;
  if ((saved.enforced_locks ?? locked).includes(path)) return undefined;
  const warning = (saved.warnings ?? []).map(problemSubject).find((s) => s?.path === path);
  return warning?.message ?? "the saved lock breaks a rule a save checks";
}

// ── Locks the editor cannot show (old files, broken saves) ──────────────────

/** Stored locks with no control here: not lockable, or on a nodepool the flavor does not have. */
export function strayLocks(draft: FlavorDraft): string[] {
  const count = nodepoolCount(draft);
  return draft.locked.filter((path) => {
    if (!isLockable(path)) return true;
    const pool = /^nodepools\[(\d+)\]\./.exec(path);
    return pool !== null && Number(pool[1]) >= count;
  });
}
