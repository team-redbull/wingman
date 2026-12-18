/**
 * The machine configs a nodepool can name (`GET /api/day1/machine-configs`,
 * ADR-0027) and the rules day1 checks an entry by. Day1 is the authority: these
 * checks only give a form instant feedback, and every problem day1 returns is
 * still shown.
 */

import { useQuery } from "@tanstack/react-query";
import { day1Api, day1Keys } from "@/lib/api/day1";
import type { ConfigEntry, MachineConfigs, Replacement } from "@/types";

/** The entry name that stands for the cluster's own network config. */
export const NETWORK_CONFIG = "nm-conf";

/**
 * The hardware that names the generic network template,
 * `mc-files/templates/nm-conf-template.bu`: for any hardware, written in the
 * cluster file as plain `nm-conf` (ADR-0027's 2026-11-12 amendment).
 */
const GENERIC_HARDWARE = "generic";

/** The catalogue and the nodepool defaults; cached a minute, like day1's own read. */
export function useMachineConfigs(enabled = true) {
  return useQuery<MachineConfigs>({
    queryKey: day1Keys.fleet.machineConfigs,
    queryFn: day1Api.fleet.machineConfigs,
    staleTime: 60_000,
    enabled,
  });
}

export function isNetworkEntry(entry: ConfigEntry): boolean {
  return entry.name === NETWORK_CONFIG;
}

/** The name the CI resolves: `nm-conf-<clusterName>-<hw>` (clusterName without `ocp4-`); plain `nm-conf` for generic. */
export function networkConfigName(clusterName: string, hardware: string): string {
  return hardware === GENERIC_HARDWARE ? NETWORK_CONFIG : `${NETWORK_CONFIG}-${clusterName}-${hardware}`;
}

/** `generic` when the catalogue has the generic template, else `null`: the hardware a network entry starts with. */
export function defaultHardware(catalog: MachineConfigs | undefined): string | null {
  return catalog?.hardware_types.some((h) => h.generic) ? GENERIC_HARDWARE : null;
}

/**
 * What replaces a static config (`kind` machine-config) or a hardware type
 * (network-config) by a replacement policy (ADR-0076); `undefined` when nothing does.
 */
export function replacementOf(catalog: MachineConfigs | undefined, entry: ConfigEntry): Replacement | undefined {
  const network = isNetworkEntry(entry);
  const from = network ? entry.hardware : entry.name;
  if (!from) return undefined;
  return catalog?.replacements?.find((r) => r.from === from && r.kind === (network ? "network-config" : "machine-config"));
}

/** `entries` with every replaced config or hardware type swapped for what replaces it, each once. */
function withReplacements(entries: ConfigEntry[], catalog: MachineConfigs | undefined): ConfigEntry[] {
  const swapped = entries.map((entry) => {
    const by = replacementOf(catalog, entry);
    if (!by) return entry;
    return isNetworkEntry(entry) ? { name: NETWORK_CONFIG, hardware: by.to } : { name: by.to };
  });
  return swapped.filter((entry, index) => swapped.findIndex((e) => e.name === entry.name && e.hardware === entry.hardware) === index);
}

/**
 * Hardware types as picker options: the generic one first (day1's order), named for what it is.
 * A type a replacement policy replaces is offered only as `keep` (the entry's own), marked replaced.
 */
export function hardwareOptions(
  catalog: MachineConfigs | undefined,
  keep: string | null = null
): { value: string; label: string; description: string }[] {
  return (catalog?.hardware_types ?? []).flatMap((h) => {
    const by = replacementOf(catalog, { name: NETWORK_CONFIG, hardware: h.name });
    if (by) return h.name === keep ? [{ value: h.name, label: h.name, description: `Replaced by ${by.to} (${by.policy})` }] : [];
    return [
      h.generic
        ? { value: h.name, label: h.name, description: `Any hardware: ${h.template}, written as plain ${NETWORK_CONFIG}` }
        : { value: h.name, label: h.name, description: h.template },
    ];
  });
}

/** Network entries without hardware get `hardware` (the default); others are kept. */
export function withHardware(entries: ConfigEntry[], hardware: string | null): ConfigEntry[] {
  if (!hardware) return entries;
  return entries.map((e) => (isNetworkEntry(e) && !e.hardware ? { name: NETWORK_CONFIG, hardware } : e));
}

/** The hint under a network entry: what the cluster file will list for it. */
export function writtenAs(entry: ConfigEntry, clusterName?: string): string | null {
  const name = fileName(entry, clusterName);
  if (!name) return null;
  return entry.hardware === GENERIC_HARDWARE
    ? `Written as ${NETWORK_CONFIG}: the generic template, for any hardware`
    : `Written as ${name}`;
}

/** What the cluster file will say for an entry; `null` while a network entry has no hardware. */
export function fileName(entry: ConfigEntry, clusterName?: string): string | null {
  if (!isNetworkEntry(entry)) return entry.name;
  if (!entry.hardware) return null;
  return networkConfigName(clusterName || "<cluster>", entry.hardware);
}

/** An entry as a request sends it: `hardware` only on `nm-conf`. */
export function cleanEntry(entry: ConfigEntry): ConfigEntry {
  return isNetworkEntry(entry) ? { name: NETWORK_CONFIG, hardware: entry.hardware ?? null } : { name: entry.name };
}

/**
 * Copies of the defaults a new nodepool starts with; none when the file is
 * missing or unusable. An `nm-conf` the file leaves to the nodepool starts as
 * generic when the catalogue has the generic template. What a replacement
 * policy replaces starts as what replaces it (ADR-0076).
 */
export function defaultConfigs(catalog: MachineConfigs | undefined): ConfigEntry[] {
  const defaults = catalog?.nodepool_defaults;
  if (!defaults || defaults.error) return [];
  return withReplacements(withHardware(defaults.configs.map(cleanEntry), defaultHardware(catalog)), catalog);
}

/** Read a template input value as config entries; anything else in the list is dropped. */
export function asEntries(value: unknown): ConfigEntry[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): ConfigEntry[] => {
    if (typeof item === "string") return item ? [{ name: item }] : [];
    if (item && typeof item === "object" && typeof (item as { name?: unknown }).name === "string") {
      const { name, hardware } = item as { name: string; hardware?: unknown };
      return [typeof hardware === "string" ? { name, hardware } : { name }];
    }
    return [];
  });
}

/**
 * The problems day1 would report for each entry, by index (§3 of the API
 * note): a network entry without a known hardware type, hardware on a static
 * config, a name `mc-files/` does not have, the same entry twice.
 *
 * `hardwareRequired: false` is for a list whose network entry takes each
 * nodepool's own hardware (the configs rule, ADR-0029): a missing hardware
 * type is then not a problem of the list.
 */
export function entryProblems(
  entries: ConfigEntry[],
  catalog: MachineConfigs | undefined,
  { hardwareRequired = true }: { hardwareRequired?: boolean } = {}
): string[][] {
  const hardware = new Set(catalog?.hardware_types.map((h) => h.name) ?? []);
  const known = new Set(catalog?.static_configs.map((c) => c.name) ?? []);
  const hardwareList = [...hardware].join(", ");
  const seen = new Map<string, number>();
  return entries.map((entry, index) => {
    const problems: string[] = [];
    if (!entry.name) problems.push("Choose a machine config");
    else if (isNetworkEntry(entry)) {
      if (!entry.hardware) {
        if (hardwareRequired) problems.push(`Choose the hardware type${hardwareList ? ` (${hardwareList})` : ""}`);
      } else if (catalog && !hardware.has(entry.hardware)) problems.push(`No hardware type '${entry.hardware}'`);
    } else {
      if (entry.hardware) problems.push(`Hardware applies only to ${NETWORK_CONFIG}`);
      if (catalog && !known.has(entry.name)) problems.push(`No machine config '${entry.name}' in mc-files/`);
    }
    const key = `${entry.name}\u0000${isNetworkEntry(entry) ? entry.hardware ?? "" : ""}`;
    const first = seen.get(key);
    if (entry.name && first !== undefined) problems.push(`The same config as entry ${first + 1}`);
    else seen.set(key, index);
    return problems;
  });
}

/** `mc-files/` or `mc-files/<folder>/`: where a static config lives, for grouping the picker. */
export function folderLabel(folder: string): string {
  return folder ? `mc-files/${folder}/` : "mc-files/";
}
