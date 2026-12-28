/**
 * What a new Customer MCE's `values.yaml` starts as (ADR-0082): another
 * MCE's, with the new name where that one's stood. The keys are those the
 * fleet's own files set; none is listed here. Pure.
 */

import { getAt, hasAt, isMapping, leaves, parseValuesYaml, pathLabel, sameValues, toYaml, type ValuePath, type Values } from "@/lib/values";
import type { MceValues } from "@/types";

/**
 * What the form holds. `from`: the MCE it starts from, `null` for none, absent
 * for the closest one (`closest`). `text`: the file once it is edited, with
 * `NAME` where the new MCE's name stands, so it follows the name.
 */
export interface ValuesDraft {
  from?: string | null;
  text?: string;
}

/** Stands for the new MCE's name in a draft; never shown and never sent. */
const NAME = "\u0000";

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/** The lifecycle in an MCE's name; `undefined` off the convention. */
const lifecycleOf = (mce: string): string | undefined => /^ocp4-([a-z]+)-mce-/.exec(mce)?.[1];

/** `text` with the MCE's name taken out, wherever it stands as a whole (`api.<name>.example`, never `<name>b`). */
export function lift(text: string, name: string): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(`(?<![A-Za-z0-9])${escaped}(?![A-Za-z0-9])`, "g"), NAME);
}

/** `text` with the new MCE's name put in. */
const fill = (text: string, name: string): string => text.replaceAll(NAME, () => name);

/** A value of `mce`'s as it would be on the MCE called `name`. */
function renamed(value: unknown, mce: string, name: string): unknown {
  const json = JSON.stringify(value);
  return json === undefined ? value : JSON.parse(fill(lift(json, mce), name));
}

/** The MCE to start from at `site`: one of the same lifecycle, else one named by the convention, else any that sets something; `null` when none does. */
function closest(files: readonly MceValues[], site: string, lifecycle: string): string | null {
  const rank = ({ mce }: MceValues) => (lifecycleOf(mce) === lifecycle ? 0 : lifecycleOf(mce) ? 1 : 2);
  const usable = files.filter((file) => file.site === site && file.problem === null && Object.keys(file.values).length > 0);
  return usable.sort((a, b) => rank(a) - rank(b) || byName(a.mce, b.mce))[0]?.mce ?? null;
}

/** The MCE the draft starts from: the one chosen, else the closest. */
export function sourceOf(draft: ValuesDraft, files: readonly MceValues[], site: string, lifecycle: string): string | null {
  return draft.from === undefined ? closest(files, site, lifecycle) : draft.from;
}

/** The new MCE's `values.yaml`: as edited, else its source's under the new name. */
export function draftText(draft: ValuesDraft, source: string | null, files: readonly MceValues[], name: string): string {
  if (draft.text !== undefined) return fill(draft.text, name);
  const file = files.find((f) => f.mce === source);
  return file ? fill(lift(toYaml(file.values), file.mce), name) : "";
}

/** The file to send: `undefined` when it sets nothing, so the site's and the platform's values apply alone. */
export function valuesToSend(text: string): string | undefined {
  const parsed = parseValuesYaml(text);
  return parsed.ok && Object.keys(parsed.values).length === 0 ? undefined : text;
}

/** A value in one line, for a hint or a list. */
export function shortValue(value: unknown): string {
  const text = typeof value === "string" ? value || '""' : JSON.stringify(value);
  return text.length > 80 ? `${text.slice(0, 79)}…` : text;
}

/** `value (mce, mce); value (mce)`: what `files` set at `path`, each distinct value once. */
function whoSets(files: readonly MceValues[], path: ValuePath): string {
  const seen: { value: unknown; mces: string[] }[] = [];
  for (const file of files) {
    const value = getAt(file.values, path);
    const same = seen.find((s) => sameValues(s.value, value));
    if (same) same.mces.push(file.mce);
    else seen.push({ value, mces: [file.mce] });
  }
  return seen.map((s) => `${shortValue(s.value)} (${s.mces.join(", ")})`).join("; ");
}

/**
 * Why the value at `path` deserves a look: a like MCE at the site has a
 * different one, or none there sets the key (a value from elsewhere, or a
 * typo); `null` when those that set it all agree with it. Like MCEs are the
 * site's of the same lifecycle, since prod and prep differ on purpose, else
 * all of the site's. An MCE's own name counts as the new one's.
 */
export function worthALook(files: readonly MceValues[], site: string, name: string, path: ValuePath, value: unknown): string | null {
  const setting = files.filter((file) => hasAt(file.values, path));
  const here = setting.filter((file) => file.site === site);
  if (here.length > 0) {
    const like = here.filter((file) => lifecycleOf(file.mce) === lifecycleOf(name));
    const others = (like.length > 0 ? like : here).filter((file) => !sameValues(renamed(getAt(file.values, path), file.mce, name), value));
    return others.length > 0 ? `Also at ${site}: ${whoSets(others, path)}` : null;
  }
  return setting.length > 0 ? `No MCE at ${site} sets it. Elsewhere: ${whoSets(setting, path)}` : "No other MCE sets it.";
}

/** Whether `path` can be added to `values`: it is not there, and nothing above it is a plain value that would be lost. */
export function canAdd(values: Values, path: ValuePath): boolean {
  if (path.length === 0 || path.some((key) => !key.trim()) || hasAt(values, path)) return false;
  return path.every((_, i) => !hasAt(values, path.slice(0, i)) || isMapping(getAt(values, path.slice(0, i))));
}

/** A key other MCEs set and the draft does not, with the value it would get. */
export interface OfferedKey {
  path: ValuePath;
  value: unknown;
  /** Whether an MCE at the new one's site sets it. */
  here: boolean;
}

/** The keys to offer, by name: what the site's MCEs set first, then what only other sites' do. */
export function offeredKeys(files: readonly MceValues[], site: string, name: string, values: Values): OfferedKey[] {
  const found = new Map<string, OfferedKey>();
  for (const file of [...files].sort((a, b) => Number(b.site === site) - Number(a.site === site) || byName(a.mce, b.mce))) {
    for (const { path, value } of leaves(file.values)) {
      const key = JSON.stringify(path);
      if (!found.has(key) && canAdd(values, path)) found.set(key, { path, value: renamed(value, file.mce, name), here: file.site === site });
    }
  }
  return [...found.values()].sort((a, b) => Number(b.here) - Number(a.here) || byName(pathLabel(a.path), pathLabel(b.path)));
}
