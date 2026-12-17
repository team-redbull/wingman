/**
 * The create-cluster form's own logic, as plain functions (ADR-0056): what a
 * failed preview or create shows, what stops the review, the add-on
 * overrides a request carries, and the words the Cluster Details fields read.
 * The flavor's rules are in flavor-locks.ts and flavor-form.ts, the form's
 * checks and day1's problems at their fields in problems.ts, the template
 * inputs' paths in form-paths.ts and their values in form-values.ts, and the
 * naming convention in naming.ts.
 */

import jsYaml from "js-yaml";
import { isApiError } from "@/lib/api-client";
import { changedPick } from "@/lib/placement";
import { offeredRelease } from "@/lib/release-tags";
import { writeErrorTitle } from "@/lib/write-errors";
import { clusterZeroProblem, zoneInfraEnvs, withZoneInfraEnvs, zoneProblems } from "@/lib/zone-form";
import type { ComboboxOption } from "@/components/ui/combobox";
import type { FormValues } from "@/components/clusters/dynamic-variable-form";
import type { CreateClusterRequest, MachineConfigs, NodeType, Placement, SpecAddon, TemplateField } from "@/types";
import type { FlavorLocks } from "./flavor-locks";
import { fieldPaths, lookup } from "./form-paths";
import { flavorProblems, placeProblems, type PlacedProblems } from "./problems";
import { defaultOverrides, labelForPath, missingRequired, pruneEmpty } from "./form-values";

export const inputCls =
  "w-full rounded-lg border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/50 transition-shadow";

export const asOption = (value: string): ComboboxOption => ({ value, label: value });

/** `a`, `a and b`, `a, b and c`. */
export function joinWords(words: string[]): string {
  return words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/** The owner input placement ranks by (ADR-0028, decision 6). */
export const OWNER_MADOR = "owner_mador";
/** How long the owner must stay as typed before placement is asked again. */
export const OWNER_DEBOUNCE_MS = 400;

// ── Inline form errors ─────────────────────────────────────────────────────────

/** Day1's problems placed at the form's fields, with the values the form sent. */
export type SentProblems = PlacedProblems & { values: FormValues };

/** A failed preview or create (the service's problem), or the form's own check. */
export type FormError =
  | {
      kind: "server";
      error: unknown;
      title: string;
      hint?: string;
      /** The spec changed under the form: offer to start again from the current one. */
      reloadSpec?: boolean;
      /** Day1's problems that are about a field of the form, shown there; the rest is listed here. */
      placed?: SentProblems;
    }
  | { kind: "form"; lines: string[] };

/**
 * Day1's 422 problems, each at the field its path names (§2 of the API note),
 * with the form's values they were about: a field shows them only until it
 * changes. `null` when none is about a field.
 */
export function placeFailure(error: unknown, schema: TemplateField[], values: FormValues): SentProblems | null {
  if (!isApiError(error, "VALIDATION_ERROR") || error.problems.length === 0) return null;
  const placed = placeProblems(error.problems, fieldPaths(schema, values));
  if (placed.placed === 0) return null;
  // FastAPI's field errors follow the problems in `messages()`; nothing of the form is about them
  const others = error.fieldErrors.length > 0 ? error.messages().slice(error.problems.length) : [];
  return { ...placed, rest: [...placed.rest, ...others], values };
}

export function describeFailure(error: unknown, what: "preview" | "create"): FormError {
  const verb = what === "preview" ? "The cluster file could not be rendered" : "The merge request was not opened";
  const server = (title: string, more: { hint?: string; reloadSpec?: boolean } = {}): FormError => ({ kind: "server", error, title, ...more });
  if (isApiError(error, "ALREADY_EXISTS")) {
    return server("This cluster name is taken", {
      hint: "A cluster with this name exists, or an open MR already creates it. Pick another name.",
    });
  }
  // The MCEs' numbers moved since the form showed them, so day1 now picks another (ADR-0050)
  const newPick = changedPick(error);
  if (newPick) {
    return server("Wingman's pick changed", {
      hint: `Wingman now picks ${newPick}: the MCEs' numbers changed since the form showed them. Check the MCE above, then review again.`,
    });
  }
  if (isApiError(error, "REVISION_CONFLICT")) {
    return server("The flavor changed since you opened it", {
      hint: "Reload the flavors and fill the form again from the current version.",
      reloadSpec: true,
    });
  }
  if (isApiError(error, "VALIDATION_ERROR")) return server(`${verb}: fix the following`);
  if (isApiError(error, "NOT_FOUND")) return server(verb, { hint: "The site, MCE or flavor no longer exists in GitLab. Reload the page." });
  return server(writeErrorTitle(error, verb));
}

/** The lines under a failure whose problems went to their fields: the rest, and where the others are. */
export function placedSummary(placed: PlacedProblems): string[] {
  return [
    ...placed.rest,
    placed.rest.length > 0
      ? `And ${placed.placed} more, marked at the fields they are about.`
      : `${placed.placed === 1 ? "One problem is" : `${placed.placed} problems are`} marked at the fields above.`,
  ];
}

/** Whether `path` still holds what was sent when day1 placed its problems. */
export function unchangedSince(placed: SentProblems | undefined, form: FormValues, path: string): boolean {
  return placed !== undefined && JSON.stringify(lookup(form, path)) === JSON.stringify(lookup(placed.values, path));
}

/** Problems at their fields: day1's (while the field still holds what was sent), and the owners' as typed. */
export function fieldProblemsOf(
  placed: SentProblems | undefined, form: FormValues, liveOwners: Record<string, string>
): Record<string, string[]> {
  const fieldProblems: Record<string, string[]> = {};
  for (const [path, lines] of Object.entries(placed?.byField ?? {})) if (unchangedSince(placed, form, path)) fieldProblems[path] = lines;
  for (const [path, problem] of Object.entries(liveOwners)) (fieldProblems[path] ??= []).push(problem);
  return fieldProblems;
}

// ── Where the cluster goes (ADR-0050) ─────────────────────────────────────────

/** Placement's answer for this site, env and version; never another question's. */
export function placementFor(
  answered: Placement | undefined, site: string, env: string, version: string
): Placement | undefined {
  return answered && answered.site === site && answered.env === env && answered.version === version ? answered : undefined;
}

/** An admin's other choice counts while it passes every check and is not the pick (decision 15). */
export function overriddenMce(choice: string | null, placement: Placement | undefined): string | null {
  return choice && placement?.candidates.some((c) => c.mce === choice && c.eligible && !c.picked) ? choice : null;
}

export interface VersionChoice {
  /** The flavor's preset, when some candidate hosts it. */
  versionDefault: { value: string; source: string } | null;
  /** The flavor presets a release none of this site's and env's candidates hosts. */
  presetNotOffered: boolean;
  /** The person's choice, while this site's and env's candidates host it. */
  chosenVersion: string | null;
  /** The version the form shows: the choice, else the preset, else none. */
  ocpVersion: string;
}

/** The OpenShift version of the form, from the releases offered (`fresh` once read for this site and env). */
export function versionChoice(
  offered: string[], fresh: boolean, preset: unknown, flavor: string | undefined, choice: string | null
): VersionChoice {
  // A flavor's preset prefills only a release some candidate hosts; one none can host leaves the field empty.
  const hasPreset = typeof preset === "string" && preset.trim() !== "";
  const presetOffered = offeredRelease(preset, offered);
  const versionDefault = presetOffered ? { value: presetOffered, source: `preset by spec ${flavor}` } : null;
  const presetNotOffered = hasPreset && fresh && !presetOffered;
  // A choice made for another site or env counts only if this one's candidates host it.
  const chosenVersion = choice !== null && offered.includes(choice) ? choice : null;
  return { versionDefault, presetNotOffered, chosenVersion, ocpVersion: chosenVersion ?? versionDefault?.value ?? "" };
}

/** What placement still waits for, in words. */
export function placementMissing(site: string, env: string, version: string): string[] {
  return [
    !site && "the site",
    !env && "prod or prep",
    !version && "the OpenShift version",
  ].filter((part): part is string => Boolean(part));
}

/** The site list's placeholder: loading, failed, none, or the prompt. */
export function sitePlaceholder(loading: boolean, failed: boolean, sites: number): string {
  if (loading) return "Loading sites…";
  if (failed) return "Sites could not be loaded";
  return sites === 0 ? "No sites in the day1 repo" : "Select site…";
}

/** The version list's placeholder: what must be chosen first, or why there is nothing to choose. */
export function versionPlaceholder(site: string, env: string, loading: boolean, failed: boolean, offered: number): string {
  if (!site) return "Choose a site first";
  if (!env) return "Choose prod or prep first";
  if (loading) return "Loading versions…";
  if (failed) return "The versions could not be listed";
  return offered === 0 ? `No ${env} MCE on ${site} hosts a version` : "Select OpenShift version…";
}

/** Under the version: what it becomes, and where the offered releases come from. */
export function versionSource(choice: Pick<VersionChoice, "chosenVersion" | "versionDefault">, site: string, env: string): string {
  if (choice.chosenVersion === null && choice.versionDefault) return `Becomes the file's mastertag; ${choice.versionDefault.source}.`;
  return env && site
    ? `Becomes the file's mastertag. The releases the ${env} MCEs on ${site} can host, from the day1 repo's upgrade/ folder.`
    : "Becomes the file's mastertag. Only releases some MCE of the site and environment can host are offered.";
}

// ── Add-on overrides ──────────────────────────────────────────────────────────

export type OverrideMode = "fields" | "yaml";

/** An add-on's key in the overrides: `team/name`. */
export const addonKey = (addon: { team: string; name: string }) => `${addon.team}/${addon.name}`;

/** The overrides a flavor's add-ons start with: their declared defaults, keyed "team/name". */
export function startingOverrides(addons: SpecAddon[]): Record<string, Record<string, unknown>> {
  const overrides: Record<string, Record<string, unknown>> = {};
  for (const addon of addons) {
    const defaults = defaultOverrides(addon.overrideable ?? []);
    if (Object.keys(defaults).length > 0) overrides[addonKey(addon)] = defaults;
  }
  return overrides;
}

export interface OverrideState {
  overrides: Record<string, Record<string, unknown>>;
  modes: Record<string, OverrideMode>;
  yamlText: Record<string, string>;
}

/** The addon overrides to send, or the problems that stop the request. */
export function collectOverrides(
  addons: SpecAddon[], { overrides: addonOverrides, modes, yamlText }: OverrideState
): { overrides: Record<string, Record<string, unknown>>; problems: string[] } {
  const overrides: Record<string, Record<string, unknown>> = {};
  const problems: string[] = [];
  for (const addon of addons) {
    const key = addonKey(addon);
    let values: Record<string, unknown>;
    if (modes[key] === "yaml") {
      try {
        const parsed = jsYaml.load(yamlText[key] ?? "");
        if (parsed !== null && parsed !== undefined && (typeof parsed !== "object" || Array.isArray(parsed))) {
          problems.push(`${key}: the values must be a YAML mapping`);
          continue;
        }
        values = (parsed as Record<string, unknown> | null) ?? {};
      } catch (e) {
        problems.push(`${key}: the values are not valid YAML (${(e as Error).message.split("\n")[0]})`);
        continue;
      }
    } else {
      values = pruneEmpty(addonOverrides[key] ?? {});
    }
    if (Object.keys(values).length > 0) overrides[key] = values;
  }
  return { overrides, problems };
}

/** The Full Values editor's first text: the current overrides, else the chart's defaults. */
export function yamlSeed(current: Record<string, unknown>, catalogDefaults: Record<string, unknown>): string {
  const base = Object.keys(current).length > 0 ? current : catalogDefaults;
  return Object.keys(base).length > 0 ? jsYaml.dump(base, { lineWidth: 120 }) : "";
}

/** The Full Values editor's text as overrides; `null` when it is not a YAML mapping (the last valid ones stay). */
export function yamlOverrides(text: string): Record<string, unknown> | null {
  try {
    const parsed = jsYaml.load(text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** What a YAML editor of an override field edits: a list or an object. */
export type YamlShape = "array" | "object";

/** An override field's YAML: the text being typed, else the value dumped. */
export function yamlText(value: unknown, fallback: unknown): string {
  return typeof value === "string" ? value : jsYaml.dump(fallback, { indent: 2, lineWidth: 120 });
}

/** Typed YAML as the field's value when it parses to the field's shape; else the text, kept as typed. */
export function yamlValue(text: string, shape: YamlShape): unknown {
  try {
    const parsed = jsYaml.load(text);
    const fits = shape === "array" ? Array.isArray(parsed) : Boolean(parsed) && typeof parsed === "object" && !Array.isArray(parsed);
    return fits ? parsed : text;
  } catch {
    return text;
  }
}

/** A list's new item, shaped like its first: the same keys, each empty of its type; else an empty text. */
export function emptyItemLike(items: unknown[]): unknown {
  const first = items[0];
  if (typeof first !== "object" || first === null) return "";
  const empty = (sample: unknown) =>
    typeof sample === "number" ? 0 : typeof sample === "boolean" ? false : Array.isArray(sample) ? [] : "";
  return Object.fromEntries(Object.entries(first).map(([key, sample]) => [key, empty(sample)]));
}

// ── The review's checks ───────────────────────────────────────────────────────

export interface WhereCheck {
  site: string;
  env: string;
  name: string;
  version: string;
  /** Placement's read failed and left no answer. */
  placementFailed: boolean;
  placement: Placement | undefined;
  mce: string;
  overridden: string | null;
  pick: string | null;
  /** The admin's reason for another MCE, cleaned. */
  reason: string;
}

/** What stops the review in Cluster Details: an empty choice, or no MCE to send (ADR-0050, decision 15). */
export function whereProblems({ site, env, name, version, placementFailed, placement, mce, overridden, pick, reason }: WhereCheck): string[] {
  const problems: string[] = [];
  if (!site) problems.push("Choose a site");
  if (!env) problems.push("Choose the environment: prod or prep");
  if (!name) problems.push("Enter a cluster name");
  if (!version) problems.push("Choose an OpenShift version");
  // The MCE Wingman picked, or an admin's other choice with its reason (ADR-0050, decision 15)
  if (site && env && version) {
    if (placementFailed && !placement) problems.push("Wingman could not pick the MCE: try again, under MCE");
    // Only this site's, env's and version's numbers are sent; a pick a just-typed owner or nodepool
    // would move is day1's 409
    else if (!placement) problems.push("Wingman is still picking the MCE");
    else if (!mce) problems.push(`No ${env} MCE on ${site} can take this cluster: see MCE`);
    else if (overridden && !reason) problems.push(`Say why ${overridden} instead of Wingman's pick ${pick}, under MCE`);
  }
  return problems;
}

export interface FormCheck {
  /** The template's inputs: read, still loading, or failed. */
  schemaState: "read" | "loading" | "failed";
  schema: TemplateField[];
  form: FormValues;
  locks: FlavorLocks;
  nodeTypes: NodeType[] | undefined;
  catalog: MachineConfigs | undefined;
  /** The template has nodepool configs and the machine configs are still loading. */
  configsLoading: boolean;
}

/** What stops the review in the template's inputs, one line each. */
export function formProblems({ schemaState, schema, form, locks, nodeTypes, catalog, configsLoading }: FormCheck): string[] {
  const problems: string[] = [];
  // Without the template's inputs the form can neither show nor check them: never send without them.
  if (schemaState === "failed") problems.push("The cluster template's inputs could not be loaded: reload the page to try again");
  else if (schemaState === "loading") problems.push("The cluster template's inputs are still loading");
  problems.push(...missingRequired(schema, withZoneInfraEnvs(form, nodeTypes), locks.values).map((path) => `${labelForPath(path)} is required`));
  problems.push(...Object.entries(zoneProblems(form, nodeTypes)).map(([i, problem]) => `Nodepool ${Number(i) + 1} › Node type: ${problem}`));
  const zero = clusterZeroProblem(form, nodeTypes); // a nodepool may be at 0, the cluster not (ADR-0075)
  if (zero) problems.push(`Nodepools: ${zero}`);
  if (configsLoading) problems.push("The machine configs are still loading");
  problems.push(...flavorProblems(form, schema, locks, catalog, labelForPath, (pool) => zoneInfraEnvs(pool, nodeTypes)));
  return problems;
}

// ── The review dialog ─────────────────────────────────────────────────────────

/** The review's Identity rows: what the request names, and who chose the MCE. */
export function reviewIdentity(request: CreateClusterRequest): [string, string][] {
  return [
    ["Cluster Name", request.name],
    ["Site", request.site],
    ["MCE", request.mce],
    ...(request.placement
      ? [[
          "Chosen by",
          request.placement.reason
            ? `You, over Wingman's pick ${request.placement.pick}: ${request.placement.reason}`
            : "Wingman's pick",
        ] as [string, string]]
      : []),
    ["OpenShift", String(request.variables.openshift_release_version ?? "")],
  ];
}
