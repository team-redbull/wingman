"use client";

/**
 * The create-cluster flow's state (ADR-0056): step 1 chooses a flavor, step 2
 * fills where the cluster goes, its name, the template's inputs and the
 * add-ons' values, and Review & Create previews the file and starts
 * provision-cluster (ADR-0042).
 */

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { cleanReason } from "@/lib/placement";
import { zonedRequest } from "@/lib/zone-form";
import type { SpecEntry, TemplateField } from "@/types";
import { requestVariables } from "./flavor-form";
import { formProblems, whereProblems } from "./model";
import { useAddonOverrides } from "./use-addon-overrides";
import { useClusterForm } from "./use-cluster-form";
import { useClusterName } from "./use-cluster-name";
import { useClusterWhere } from "./use-cluster-where";
import { useCreateSubmit } from "./use-create-submit";
import { useMcePlacement } from "./use-mce-placement";

export function useCreateCluster() {
  const queryClient = useQueryClient();
  const [step, setStep] = useState<"spec" | "vars">("spec");
  const [selectedSpec, setSelectedSpec] = useState<SpecEntry | null>(null);

  const { data: specs, isLoading: specsLoading, error: specsError } = useQuery<SpecEntry[]>({
    queryKey: day1Keys.specs.all,
    queryFn: day1Api.specs.list,
    staleTime: 60_000,
  });

  // Template schema — parsed server-side from the Jinja2 AST; drives the dynamic form
  const { data: templateSchema, isLoading: schemaLoading, error: schemaError } = useQuery<TemplateField[]>({
    queryKey: day1Keys.specs.templateSchema,
    queryFn: day1Api.specs.templateSchema,
    staleTime: 300_000,
  });
  const schema = useMemo(() => templateSchema ?? [], [templateSchema]);

  const on = step === "vars";
  const addons = useAddonOverrides(on);
  const where = useClusterWhere(on, selectedSpec);
  const [typesMce, setTypesMce] = useState("");
  const form = useClusterForm(on, selectedSpec, schema, typesMce, where.site);
  const placed = useMcePlacement(where, form, selectedSpec?.metadata.name);
  if (placed.mce !== typesMce) setTypesMce(placed.mce); // the next render reads this MCE's node types
  const name = useClusterName(on, selectedSpec, where, placed);
  const submit = useCreateSubmit(schema, form.formValues);

  const handleSelectSpec = (spec: SpecEntry) => {
    setSelectedSpec(spec);
    where.reset();
    form.setDynamicValues(null);
    submit.reset();
    addons.reset(spec.spec.day2.addons);
    setStep("vars");
  };

  // Step 2's button: every check the form can make, then day1's preview of the file
  const handleReview = () => {
    if (!selectedSpec) return;
    submit.setFormError(null);
    const reason = cleanReason(where.overrideReason);
    const { site, env, version } = where;
    const { formValues, locks, nodeTypes } = form;
    const problems = whereProblems({
      site, env, version, name: name.trimmedName, reason,
      placementFailed: placed.placementRead.isError, placement: placed.placement,
      mce: placed.mce, overridden: placed.overridden, pick: placed.pick,
    });
    where.setReasonMissing(Boolean(placed.overridden) && !reason);
    problems.push(...formProblems({
      schemaState: schemaError ? "failed" : !templateSchema ? "loading" : "read",
      schema, form: formValues, locks, nodeTypes, catalog: form.catalog,
      configsLoading: form.hasConfigs && form.catalogLoading,
    }));
    const { overrides, problems: overrideProblems } = addons.collect(selectedSpec.spec.day2.addons);
    problems.push(...overrideProblems);
    if (problems.length > 0) {
      submit.showError({ kind: "form", lines: problems });
      return;
    }
    submit.preview({
      name: name.trimmedName,
      site,
      mce: placed.mce,
      spec_name: selectedSpec.metadata.name,
      spec_version: selectedSpec.metadata.version,
      // Locked values exactly as the flavor has them; config entries and owners as day1 reads them
      variables: { ...zonedRequest(requestVariables(formValues, locks), nodeTypes), openshift_release_version: version },
      ...(Object.keys(overrides).length > 0 ? { addon_overrides: overrides } : {}),
      // Day1 runs the placement again: the pick shown, so a changed pick is a 409, not a silent move
      placement: { pick: placed.pick, reason: placed.overridden ? reason : null },
    });
  };

  const reloadSpecs = () => {
    queryClient.invalidateQueries({ queryKey: day1Keys.specs.all });
    submit.setFormError(null);
    setSelectedSpec(null);
    setStep("spec");
  };

  const back = () => {
    setStep("spec");
    submit.setFormError(null);
  };

  return {
    step, selectedSpec, specs, specsLoading, specsError, schema, schemaLoading, schemaError,
    where, form, placed, name, addons, submit,
    handleSelectSpec, handleReview, reloadSpecs, back,
  };
}
