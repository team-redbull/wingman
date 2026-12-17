"use client";

/**
 * The template inputs of the create form: the flavor's locks, presets and
 * starting nodepools (ADR-0026 to ADR-0029), the values the person changed,
 * the machine configs a nodepool may name (§1), and the node types of the
 * MCE placement picked last with server-scan's servers at the site (ADR-0072).
 */

import { useMemo, useState } from "react";
import type { FormValues } from "@/components/clusters/dynamic-variable-form";
import { flavorNames } from "@/lib/logical-names";
import { useMachineConfigs } from "@/lib/machine-configs";
import type { SpecEntry, TemplateField } from "@/types";
import { flavorLocks, ruleLockLabels } from "./flavor-locks";
import { newNodepool, presetPaths, seedCreateForm } from "./flavor-form";
import { CONFIGS, NODEPOOLS } from "./form-paths";
import { useNodeTypes, useServerSupply } from "./use-node-types";

export type ClusterForm = ReturnType<typeof useClusterForm>;

/** Whether the flavor declares its logical nodepools: it has some, each with a name (ADR-0075). */
function declaresPools(spec: SpecEntry | null): boolean {
  const names = spec ? flavorNames(spec.spec.day1) : null;
  return names !== null && names.length > 0 && names.every(Boolean);
}

export function useClusterForm(on: boolean, selectedSpec: SpecEntry | null, schema: TemplateField[], typesMce: string, site: string) {
  // `null` = untouched: the form shows the spec's structure and presets.
  const [dynamicValues, setDynamicValues] = useState<FormValues | null>(null);

  // What a nodepool's configs may name, and the defaults a new nodepool starts with (§1)
  const {
    data: catalog, isLoading: catalogLoading, error: catalogError,
  } = useMachineConfigs(on);
  const nodepoolsField = schema.find((f) => f.name === NODEPOOLS && f.type === "list" && f.fields?.length);
  const hasConfigs = Boolean(nodepoolsField?.fields?.some((f) => f.name === CONFIGS && f.type === "list"));

  // The flavor's locks, presets and starting nodepools (ADR-0026 to ADR-0029)
  const locks = useMemo(
    () => (selectedSpec ? flavorLocks(selectedSpec) : { values: new Map<string, unknown>(), rule: null, tuning: null }),
    [selectedSpec]
  );
  const seed = useMemo(
    () => (selectedSpec ? seedCreateForm(selectedSpec, schema, locks, catalog) : { values: {}, fixedNodepools: 0 }),
    [selectedSpec, schema, locks, catalog]
  );
  // A flavor sets no replicas: each cluster sets them per zone, an old flavor's only where they start (ADR-0040, 2026-12-03)
  const formValues = dynamicValues ?? seed.values;
  const presets = useMemo(
    () => (selectedSpec ? presetPaths(selectedSpec, schema, locks) : new Set<string>()),
    [selectedSpec, schema, locks]
  );
  const lockedPaths = useMemo(() => new Set(locks.values.keys()), [locks]);
  const nodepoolCount = Array.isArray(formValues[NODEPOOLS]) ? formValues[NODEPOOLS].length : 0;
  const lockLabels = useMemo(() => ruleLockLabels(locks, nodepoolCount), [locks, nodepoolCount]);
  // A flavor that names every nodepool declares its logical nodepools: a cluster adds node types to
  // them, never a nodepool (ADR-0075, 1a). One saved before names (any unnamed) still lets it add some.
  const declared = useMemo(() => declaresPools(selectedSpec), [selectedSpec]);
  const growableLists = useMemo(
    () => (nodepoolsField && !declared ? { [NODEPOOLS]: { fixed: seed.fixedNodepools, create: () => newNodepool(schema, locks, catalog) } } : undefined),
    [nodepoolsField, declared, seed.fixedNodepools, schema, locks, catalog]
  );

  // The node types of the MCE placement picked last (ADR-0072), and server-scan's servers at its site
  const { data: nodeTypes, zones: mceZones, isLoading: nodeTypesLoading, error: nodeTypesError } = useNodeTypes(typesMce, on, formValues);
  const supply = useServerSupply(site, on);

  return {
    formValues, setDynamicValues, catalog, catalogLoading, catalogError, nodepoolsField, hasConfigs,
    locks, presets, lockedPaths, lockLabels, growableLists,
    nodeTypes, mceZones, nodeTypesLoading, nodeTypesError, supply,
  };
}
