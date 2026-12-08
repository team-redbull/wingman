"use client";

/**
 * The flavor's day2 add-ons' values on the new cluster: each add-on's
 * overrideable fields, or its full values as YAML, seeded from the day2
 * catalog's chart defaults.
 */

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api-client";
import { day2Api, day2Keys } from "@/lib/day2";
import type { CatalogEntry, SpecAddon } from "@/types";
import { setValueAtPath } from "./form-values";
import { collectOverrides, startingOverrides, yamlOverrides, yamlSeed, type OverrideMode } from "./model";

export type AddonOverrides = ReturnType<typeof useAddonOverrides>;

export function useAddonOverrides(on: boolean) {
  // The day2 catalog: the Sig values seed the full values YAML editor
  const { data: addonCatalog = [] } = useQuery<CatalogEntry[]>({
    queryKey: day2Keys.catalog,
    queryFn: () => api.get<CatalogEntry[]>(day2Api.catalog),
    staleTime: 120_000,
    enabled: on,
  });
  // Nested Helm values per spec addon, keyed "team/name".
  const [addonOverrides, setAddonOverrides] = useState<Record<string, Record<string, unknown>>>({});
  const [overrideModes, setOverrideModes] = useState<Record<string, OverrideMode>>({});
  const [addonYamlText, setAddonYamlText] = useState<Record<string, string>>({});

  /** A flavor chosen: its add-ons start from their declared defaults, in the fields. */
  const reset = (addons: SpecAddon[]) => {
    setAddonOverrides(startingOverrides(addons));
    setOverrideModes({});
    setAddonYamlText({});
  };

  const toggleYamlMode = (addonKey: string, enable: boolean, catalogDefaults: Record<string, unknown>) => {
    if (enable) {
      // Seed the editor: current overrides, else the chart's defaults
      setAddonYamlText((prev) => ({ ...prev, [addonKey]: yamlSeed(addonOverrides[addonKey] ?? {}, catalogDefaults) }));
    } else {
      // Keep the last valid overrides
      const parsed = yamlOverrides(addonYamlText[addonKey] ?? "");
      if (parsed) setAddonOverrides((prev) => ({ ...prev, [addonKey]: parsed }));
    }
    setOverrideModes((prev) => ({ ...prev, [addonKey]: enable ? "yaml" : "fields" }));
  };

  return {
    addonCatalog, addonOverrides, overrideModes, addonYamlText, reset, toggleYamlMode,
    setField: (addonKey: string, path: string, value: unknown) =>
      setAddonOverrides((prev) => ({ ...prev, [addonKey]: setValueAtPath(prev[addonKey] ?? {}, path, value) })),
    setYamlText: (addonKey: string, text: string) => setAddonYamlText((prev) => ({ ...prev, [addonKey]: text })),
    /** The overrides to send, or the problems that stop the request. */
    collect: (addons: SpecAddon[]) =>
      collectOverrides(addons, { overrides: addonOverrides, modes: overrideModes, yamlText: addonYamlText }),
  };
}
