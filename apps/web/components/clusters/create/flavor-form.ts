/**
 * What a flavor (a cluster spec) sets on the create form in flavors v2:
 * locked values, presets, the configs rule, the tuning rule, the nodepool
 * defaults and the image mirrors, each preset or locked as a whole (ADR-0063)
 * (docs/notes/2026-11-08-flavors-v2-api-changes.md §1-§6 and §9;
 * ADR-0026 to ADR-0029; docs/notes/2026-11-15-tuning-profiles-api.md, ADR-0061). Day1 is the authority and checks all of it again: this mirrors
 * its rules so the form shows what day1 will accept, and every problem day1
 * returns is still shown, at its field when the form has that field.
 *
 * This file seeds the form and builds the request; the locks are in
 * flavor-locks.ts, the paths in form-paths.ts, and the form's checks and
 * day1's problems at their fields in problems.ts.
 */

import { seedFromStructure, type FieldValue, type FieldValueMap, type FormValues } from "@/components/clusters/dynamic-variable-form";
import { asEntries, cleanEntry, defaultConfigs, defaultHardware, isNetworkEntry, withHardware } from "@/lib/machine-configs";
import { TUNING, isTuningPath, tuningNames } from "@/lib/tuning-profiles";
import { isMirrorInput } from "@/lib/image-mirrors";
import { withoutDefaultPolicy } from "@/lib/nodepool-policy";
import type { ConfigEntry, MachineConfigs, SpecEntry, TemplateField } from "@/types";
import type { FlavorLocks } from "./flavor-locks";
import { CONFIGS, NODEPOOLS, OWNER_INPUTS, assignExisting, isConfigsPath, isMap, lookup, nodepoolConfigsPath } from "./form-paths";

// ── Seeding the form ──────────────────────────────────────────────────────────

/** The template's `nodepools` list, its `configs` field and its `tuning_config` field, when it has them. */
function nodepoolFields(schema: TemplateField[]): { fields: TemplateField[]; configs: boolean; tuning: boolean } | null {
  const pools = schema.find((f) => f.name === NODEPOOLS && f.type === "list" && f.fields?.length);
  if (!pools?.fields) return null;
  return {
    fields: pools.fields,
    configs: pools.fields.some((f) => f.name === CONFIGS && f.type === "list"),
    tuning: pools.fields.some((f) => f.name === TUNING),
  };
}

/** A nodepool's tuning as the form keeps it: a list of names; under the rule, the rule's. */
function withTuning(pool: FieldValueMap, locks: FlavorLocks): FieldValueMap {
  return { ...pool, [TUNING]: locks.tuning ? [...locks.tuning] : tuningNames(pool[TUNING]) };
}

/** Config entries as the form keeps them: `hardware` only on a network entry that has one. */
export function formEntries(entries: ConfigEntry[]): FieldValueMap[] {
  return entries.map((e): FieldValueMap =>
    isNetworkEntry(e) && e.hardware ? { name: e.name, hardware: e.hardware } : { name: e.name }
  );
}

/** The configs a nodepool without the flavor's starts with: the rule's names, else the nodepool defaults (§1). */
function startingConfigs(locks: FlavorLocks, catalog: MachineConfigs | undefined): FieldValueMap[] {
  // The rule's nm-conf leaves the hardware to the nodepool: it starts at the default (generic, when there is one)
  return formEntries(withHardware(locks.rule ?? defaultConfigs(catalog), defaultHardware(catalog)));
}

/** A nodepool added in the form: the template's defaults, with the starting configs. */
export function newNodepool(schema: TemplateField[], locks: FlavorLocks, catalog: MachineConfigs | undefined): FieldValueMap {
  const pools = nodepoolFields(schema);
  const pool = seedFromStructure({}, pools?.fields ?? []);
  const configured = pools?.configs ? { ...pool, [CONFIGS]: startingConfigs(locks, catalog) } : pool;
  return pools?.tuning ? withTuning(configured, locks) : configured;
}

export interface CreateFormSeed {
  values: FormValues;
  /** The nodepools the flavor sets; the form adds more, but cannot remove these. */
  fixedNodepools: number;
}

/**
 * The form a flavor starts: its `structure` (the number of nodepools), its
 * values in place (presets and locked values, per nodepool), and every
 * nodepool whose configs the flavor does not set filled with the rule's
 * names or the nodepool defaults. Presets are merged under what the form
 * sends, and a sent list replaces the flavor's, so the form must start from
 * them rather than leave them blank.
 */
export function seedCreateForm(
  spec: SpecEntry,
  schema: TemplateField[],
  locks: FlavorLocks,
  catalog: MachineConfigs | undefined
): CreateFormSeed {
  const presets = spec.spec.day1.values ?? {};
  const seeded = seedFromStructure(spec.spec.day1.structure ?? {}, schema);
  for (const field of schema) {
    if (!(field.name in presets)) continue;
    const preset = presets[field.name];
    const current = seeded[field.name];
    if (field.type === "list" && field.fields?.length && Array.isArray(preset) && Array.isArray(current)) {
      // Per item: the structure's fields, then what the flavor sets on that item
      seeded[field.name] = Array.from({ length: Math.max(current.length, preset.length) }, (_, i) => ({
        ...(isMap(current[i]) ? (current[i] as FieldValueMap) : seedFromStructure({}, field.fields!)),
        ...(isMap(preset[i]) ? (preset[i] as FieldValueMap) : {}),
      }));
    } else {
      seeded[field.name] = preset as FieldValue;
    }
  }
  const pools = nodepoolFields(schema);
  const items = Array.isArray(seeded[NODEPOOLS]) ? (seeded[NODEPOOLS] as FieldValue[]) : [];
  if (pools?.configs) {
    seeded[NODEPOOLS] = items.map((item, i) =>
      isMap(item) && !Array.isArray(lookup(presets, nodepoolConfigsPath(i)))
        ? { ...item, [CONFIGS]: startingConfigs(locks, catalog) }
        : item
    );
  }
  if (pools?.tuning && Array.isArray(seeded[NODEPOOLS])) {
    seeded[NODEPOOLS] = (seeded[NODEPOOLS] as FieldValue[]).map((item) => (isMap(item) ? withTuning(item as FieldValueMap, locks) : item));
  }
  return { values: seeded, fixedNodepools: pools ? items.length : 0 };
}

/**
 * The fields the flavor prefills and leaves editable. Under the rule a
 * nodepool's configs are not a preset (their names are locked) although the
 * hardware type in them is.
 */
export function presetPaths(spec: SpecEntry, schema: TemplateField[], locks: FlavorLocks): Set<string> {
  const presets = spec.spec.day1.values ?? {};
  const paths = new Set<string>();
  const add = (path: string) => {
    if (locks.values.has(path) || (locks.rule && isConfigsPath(path)) || (locks.tuning && isTuningPath(path))) return;
    paths.add(path);
  };
  for (const field of schema) {
    const value = presets[field.name];
    if (value === undefined) continue;
    // The image mirrors are one preset, as a whole (ADR-0063)
    if (field.type === "list" && field.fields?.length && Array.isArray(value) && !isMirrorInput(field.name)) {
      value.forEach((item, i) => {
        if (!isMap(item)) return;
        for (const sub of field.fields!) if (item[sub.name] !== undefined) add(`${field.name}[${i}].${sub.name}`);
      });
    } else {
      add(field.name);
    }
  }
  return paths;
}

// ── The request ───────────────────────────────────────────────────────────────

/**
 * The template inputs to send: config entries as §3 writes them, tuning
 * profiles as a list of names (the tuning rule's under it), owners as text
 * (§4), no scale-down policy for the platform default, and every locked
 * value exactly as the flavor has it (day1 compares them as JSON, so
 * `{hardware: null}` would not be the same value).
 */
export function requestVariables(form: FormValues, locks: FlavorLocks): Record<string, unknown> {
  let vars: Record<string, unknown> = structuredClone(form);
  const pools = vars[NODEPOOLS];
  if (Array.isArray(pools)) {
    vars[NODEPOOLS] = pools.map((raw) => {
      if (!isMap(raw)) return raw;
      const pool = withoutDefaultPolicy(raw); // the platform default is no key (ADR-0062)
      const configured = Array.isArray(pool[CONFIGS]) ? { ...pool, [CONFIGS]: asEntries(pool[CONFIGS]).map(cleanEntry) } : pool;
      if (locks.tuning) return { ...configured, [TUNING]: [...locks.tuning] };
      return TUNING in configured ? { ...configured, [TUNING]: tuningNames(configured[TUNING]) } : configured;
    });
  }
  for (const owner of OWNER_INPUTS) {
    if (typeof vars[owner] === "number" && !locks.values.has(owner)) vars[owner] = String(vars[owner]);
  }
  for (const [path, value] of locks.values) vars = assignExisting(vars, path, structuredClone(value));
  return vars;
}
