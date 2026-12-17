"use client";

import { AlertTriangle, Info } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { ProblemList } from "@/components/common/problem-list";
import { DynamicVariableForm, FlavorBadge, type FieldInputContext } from "@/components/clusters/dynamic-variable-form";
import { ConfigListEditor } from "@/components/machine-configs/config-list-editor";
import { TuningProfilesPicker } from "@/components/tuning/tuning-profiles-picker";
import { mirrorCreateInput } from "@/components/image-mirrors/mirror-create-input";
import { nodepoolCreateInput } from "@/components/clusters/nodepool-create-input";
import { NodeTypesSource, zoneCreateInput, type ZoneContext } from "@/components/clusters/node-type-input";
import { isMirrorInput } from "@/lib/image-mirrors";
import { asEntries, NETWORK_CONFIG } from "@/lib/machine-configs";
import { infraEnvsOf } from "@/lib/node-types";
import { isTuningPath, tuningNames } from "@/lib/tuning-profiles";
import { clusterZeroProblem, withPool, zoneProblems } from "@/lib/zone-form";
import { clusterNeeds } from "@/lib/zone-supply";
import type { SpecEntry, TemplateField } from "@/types";
import { formEntries } from "./flavor-form";
import { isConfigsPath, OWNER_INPUTS } from "./form-paths";
import { ownerProblems } from "./problems";
import { fieldProblemsOf, unchangedSince, type FormError } from "./model";
import { OwnerInput } from "./owner-input";
import type { ClusterForm } from "./use-cluster-form";

interface ConfigurationProps {
  selectedSpec: SpecEntry;
  schema: TemplateField[];
  form: ClusterForm;
  /** The MCE placement picked, or `""`. */
  mce: string;
  /** The chart's clusterName, for a network config's file name. */
  chartName: string;
  formError: FormError | null;
}

/** What the flavor fixes on every cluster, and what it only prefills. */
function FlavorLegend({ selectedSpec, form }: { selectedSpec: SpecEntry; form: ClusterForm }) {
  const { lockedPaths, locks, presets, growableLists } = form;
  return (
    <div>
      <h2 className="text-sm font-semibold">Cluster Configuration</h2>
      <p className="text-xs text-muted-foreground mt-0.5">
        Fill in the values below. <span className="font-medium">{selectedSpec.metadata.name}</span>{" "}
        {growableLists ? "sets the nodepools the cluster starts with; add more at the end." : "sets the cluster's nodepools: give each its node types and nodes per zone (a new nodepool is a flavor change)."}
      </p>
      {(lockedPaths.size > 0 || locks.rule || presets.size > 0) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-muted-foreground" data-testid="flavor-legend">
          {(lockedPaths.size > 0 || locks.rule) && (
            <span className="inline-flex items-center gap-1.5">
              <FlavorBadge kind="locked" flavor={selectedSpec.metadata.name} />
              the flavor&apos;s value; every cluster of it gets it
            </span>
          )}
          {presets.size > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <FlavorBadge kind="preset" flavor={selectedSpec.metadata.name} />
              prefilled; yours to change
            </span>
          )}
        </div>
      )}
      {locks.rule && (
        <p className="mt-2 text-xs text-muted-foreground flex items-start gap-1.5" data-testid="configs-rule">
          <Info className="h-3.5 w-3.5 shrink-0 mt-px" />
          <span className="min-w-0 break-words">
            Every nodepool has exactly{" "}
            {locks.rule.map((e, i) => (
              <span key={e.name}>
                {i > 0 && ", "}
                <code className="font-mono text-[11px]">{e.name}</code>
              </span>
            ))}
            . The names are locked; choose each nodepool&apos;s hardware type for its {NETWORK_CONFIG}.
          </span>
        </p>
      )}
    </div>
  );
}

/** The flavor's broken rules, and the reads the form could not make. */
function FormNotices({ selectedSpec, form, mce }: { selectedSpec: SpecEntry; form: ClusterForm; mce: string }) {
  const { mceZones, nodeTypesError, hasConfigs, catalog, catalogError } = form;
  return (
    <>
      {selectedSpec.warnings && selectedSpec.warnings.length > 0 && (
        <div className="rounded-lg border border-status-warning/30 bg-status-warning/5 px-3.5 py-3 text-xs text-status-warning-fg space-y-1" data-testid="flavor-warnings">
          <p className="font-medium flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {selectedSpec.metadata.name} breaks rules day1 checks when a flavor is saved; a lock among them is not enforced
          </p>
          <ul className="list-disc pl-5 space-y-0.5">
            {selectedSpec.warnings.map((w, i) => <li key={i} className="break-words">{w}</li>)}
          </ul>
        </div>
      )}
      {mce && <NodeTypesSource zones={mceZones} />}
      {nodeTypesError && (
        <div data-testid="infraenv-hint">
          <ProblemList error={nodeTypesError} title={`The node types could not be listed from ${mce}; type each nodepool's with its zone, like c200-mtl-az1`} />
        </div>
      )}
      {hasConfigs && Boolean(catalogError) && (
        <div data-testid="machine-configs-error">
          <ProblemList error={catalogError} title="The machine configs could not be loaded: new nodepools start without the defaults, and day1 checks the names" />
        </div>
      )}
      {hasConfigs && catalog?.nodepool_defaults.error && (
        <div data-testid="nodepool-defaults-error">
          <ProblemList
            lines={catalog.nodepool_defaults.problems.length > 0 ? catalog.nodepool_defaults.problems : [catalog.nodepool_defaults.error]}
            title={`${catalog.nodepool_defaults.path} cannot be used, so new nodepools start with no machine configs`}
          />
        </div>
      )}
    </>
  );
}

/** Every nodepool at 0 nodes: each would write no NodePool (ADR-0075), so the cluster would have none. */
function ZeroLine({ problem }: { problem: string | null }) {
  if (!problem) return null;
  return (
    <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive" data-testid="nodepools-zero">
      <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
      {problem}
    </p>
  );
}

/** The template's inputs: the flavor's structure, values filled here, with the create form's own inputs. */
function ConfigurationCard({ selectedSpec, schema, form, mce, chartName, formError }: ConfigurationProps) {
  const { formValues, setDynamicValues, locks, catalog, catalogLoading, nodeTypes, nodeTypesLoading, mceZones, supply } = form;

  // Problems at their fields: day1's (while the field still holds what was sent), and the owners' as typed
  const placed = formError?.kind === "server" ? formError.placed : undefined;
  const liveOwners = ownerProblems(formValues, schema, locks);
  const fieldProblems = fieldProblemsOf(placed, formValues, liveOwners);
  const zones: ZoneContext = {
    nodeTypes, mceZones, supply, needs: clusterNeeds(formValues, nodeTypes), loading: nodeTypesLoading && Boolean(mce),
    problems: zoneProblems(formValues, nodeTypes), setPool: (index, pool) => setDynamicValues(withPool(formValues, index, pool)),
  };

  // The create form's own inputs; `undefined` leaves a field to the form
  const renderInput = (input: FieldInputContext) => {
    const { field, path, value, onChange, locked } = input;
    const zoned = zoneCreateInput(input, formValues, zones);
    if (zoned !== undefined) return zoned;
    if (OWNER_INPUTS.includes(path) && !locked) {
      return <OwnerInput field={field} value={value} onChange={onChange} invalid={path in liveOwners} />;
    }
    const index = Number(/\[(\d+)\]/.exec(path)?.[1] ?? 0);
    if (isTuningPath(path)) {
      return <TuningProfilesPicker names={tuningNames(value)} onChange={onChange} readOnly={locks.tuning !== null || locked} label={`Nodepool ${index + 1} tuning profiles`} testId={`nodepool-${index}-tuning`} />;
    }
    if (isMirrorInput(path)) return mirrorCreateInput(input, formValues);
    const ownControl = nodepoolCreateInput(input, formValues, nodeTypes, nodeTypesLoading);
    if (ownControl !== undefined) return ownControl;
    if (!isConfigsPath(path)) return undefined;
    return (
      <ConfigListEditor
        entries={asEntries(value)}
        onChange={(entries) => onChange(formEntries(entries))}
        catalog={catalog}
        loading={catalogLoading}
        readOnly={locked}
        namesLocked={locks.rule !== null}
        clusterName={chartName || undefined}
        problems={unchangedSince(placed, formValues, path) ? placed?.byEntry[path] : undefined}
        label={`Nodepool ${index + 1} configs`}
        hideLabel
        testId={`nodepool-${index}-configs`}
      />
    );
  };

  return (
    <div className="bg-card rounded-xl border shadow-sm p-5 space-y-4">
      <FlavorLegend selectedSpec={selectedSpec} form={form} />
      <FormNotices selectedSpec={selectedSpec} form={form} mce={mce} />
      <DynamicVariableForm
        schema={schema}
        values={formValues}
        onChange={setDynamicValues}
        mode="cluster-create"
        infraEnvOptions={nodeTypes ? infraEnvsOf(nodeTypes) : undefined}
        infraEnvsLoading={nodeTypesLoading && Boolean(mce)}
        flavorName={selectedSpec.metadata.name}
        lockedPaths={form.lockedPaths}
        lockLabels={form.lockLabels}
        presetPaths={form.presets}
        problems={fieldProblems}
        renderInput={renderInput}
        growableLists={form.growableLists}
      />
      <ZeroLine problem={clusterZeroProblem(formValues, nodeTypes)} />
    </div>
  );
}

/** Cluster Configuration — structure from spec, values filled here. */
export function ConfigurationSection({ schemaLoading, schemaError, ...props }: ConfigurationProps & {
  schemaLoading: boolean; schemaError: unknown;
}) {
  const { form, schema } = props;
  if (schemaLoading || (form.hasConfigs && form.catalogLoading)) return <Skeleton className="h-48 rounded-xl" />;
  if (schemaError) return <ProblemList error={schemaError} title="The cluster template's inputs could not be loaded" />;
  if (schema.length === 0) {
    return (
      <div className="rounded-xl border border-status-warning/30 bg-status-warning/5 p-4 text-sm text-status-warning-fg flex items-start gap-2">
        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
        The cluster template takes no inputs besides the name, site, MCE and version, or the specs project has no cluster-template.j2.
      </div>
    );
  }
  return <ConfigurationCard {...props} />;
}
