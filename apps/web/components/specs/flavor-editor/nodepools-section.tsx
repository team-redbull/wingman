"use client";

import { useState } from "react";
import { AlertTriangle, ChevronRight, Network, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { ConfigListEditor } from "@/components/machine-configs/config-list-editor";
import { TuningCatalogProblems } from "@/components/tuning/tuning-profiles-picker";
import { useTuningProfiles } from "@/lib/tuning-profiles";
import { NETWORK_CONFIG, defaultHardware, hardwareOptions, isNetworkEntry } from "@/lib/machine-configs";
import { cn } from "@/lib/utils";
import type { ConfigEntry, MachineConfigs, TemplateField } from "@/types";
import { ValueField } from "./controls";
import { ConfigsModeChoice } from "./configs-mode-choice";
import { EveryNodepoolPanel } from "./every-nodepool-panel";
import { NodeLabelsEditor, PresetInput } from "./inputs";
import { InfraEnvsPreset } from "./infra-envs-preset";
import { NodeTypeField } from "./node-type-field";
import { NameField } from "./name-field";
import { INFRA_ENVS_INPUT } from "@/lib/infra-envs";
import { LegacyReplicasNote } from "./legacy-replicas-note";
import { NodepoolFrame } from "./nodepool-frame";
import { PolicyField } from "./policy-field";
import { TuningField } from "./tuning-field";
import { chooseConfigsMode, isTuningRule, keepTuningRule } from "./tuning-model";
import {
  addNodepool,
  configsMode,
  hardwareOf,
  isLocked,
  nodepoolCount,
  nodepoolPath,
  nodepoolValues,
  otherPoolInputs,
  poolConfigs,
  removeNodepool,
  setLocked,
  setNodepoolValue,
  setPoolHardware,
  type FlavorDraft,
  type LegacyReplicas,
} from "./model";

type Update = (change: (draft: FlavorDraft) => FlavorDraft) => void;

const names = (entries: ConfigEntry[]) => entries.map((e) => e.name).join(", ");

/** What `nodepool-defaults.yaml` gives a new nodepool, or why it gives nothing. */
function DefaultsNote({ catalog, rule, tuning, defaults }: { catalog: MachineConfigs | undefined; rule: boolean; tuning: boolean; defaults: ConfigEntry[] }) {
  if (rule) {
    const gets = tuning ? "configs and tuning profiles" : "configs";
    return defaultHardware(catalog) ? (
      <>A new nodepool gets the rule&apos;s {gets}, its network hardware at generic (any hardware); change it if it needs its own.</>
    ) : (
      <>A new nodepool gets the rule&apos;s {gets}; choose its network hardware.</>
    );
  }
  const nd = catalog?.nodepool_defaults;
  if (!nd) return null;
  if (nd.error) return <>New nodepools start empty: {nd.path} cannot be used.</>;
  if (!nd.found || defaults.length === 0) return <>New nodepools start with no machine configs (the specs repo has no {nd.path}).</>;
  return <>A new nodepool starts with the defaults: {names(defaults)}.</>;
}

function DefaultsProblems({ catalog }: { catalog: MachineConfigs | undefined }) {
  const nd = catalog?.nodepool_defaults;
  if (!nd || (!nd.error && nd.problems.length === 0)) return null;
  return (
    <div role="status" className="flex items-start gap-2 rounded-lg border border-status-warning/30 bg-status-warning/10 px-3 py-2.5 text-xs text-status-warning-fg">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      <div className="min-w-0 space-y-0.5">
        <p className="font-medium">
          {nd.error ? `${nd.path} cannot be used: ${nd.error}` : `Some nodepool defaults in ${nd.path} would not resolve:`}
        </p>
        {nd.problems.length > 0 && (
          <ul className="list-disc pl-4">
            {nd.problems.map((p) => (
              <li key={p} className="break-words">{p}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/**
 * Part 2: how many nodepools a cluster of the flavor starts with and, for
 * each, its node type, machine configs, node labels and tuning profiles, each
 * a preset or locked (by position, §6), or the configs and tuning profiles
 * locked for every nodepool as rules in one panel (§9, ADR-0061). A new
 * nodepool starts with the nodepool defaults (ADR-0027). Never replicas: each
 * cluster sets them per zone at create (ADR-0040's 2026-12-03 amendment), and
 * a flavor that still sets them says so (`legacy`).
 */
export function NodepoolsSection({
  draft,
  update,
  catalog,
  catalogLoading,
  defaults,
  schema,
  problems,
  configProblems,
  notEnforced,
  legacy,
}: {
  draft: FlavorDraft;
  update: Update;
  /** The replicas the loaded flavor still sets (from before 3.75.0); a save drops them. */
  legacy: LegacyReplicas | null;
  catalog: MachineConfigs | undefined;
  catalogLoading: boolean;
  /** Why a saved lock is not enforced (it breaks a rule); `undefined` when it is. */
  notEnforced: (path: string) => string | undefined;
  /** Copies of the nodepool defaults (none when the file is missing or unusable). */
  defaults: ConfigEntry[];
  schema: TemplateField[];
  /** Problems shown at a field: the editor's own and day1's, deeper ones prefixed. */
  problems: (path: string, options?: { deeper?: boolean }) => string[];
  /** Day1's problems for one config list, by entry index. */
  configProblems: (path: string) => Record<number, string[]>;
}) {
  const mode = configsMode(draft);
  const rule = mode === "rule";
  const count = nodepoolCount(draft);
  // Entering the rule includes the tuning rule only when tuning/ offers profiles
  const offered = (useTuningProfiles().data?.profiles.length ?? 0) > 0;

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <ConfigsModeChoice
          mode={mode}
          onChange={(m) => update((d) => chooseConfigsMode(d, m, defaults, defaultHardware(catalog), offered))}
        />
        <DefaultsProblems catalog={catalog} />
        <TuningCatalogProblems />
      </div>

      {rule && (
        <EveryNodepoolPanel
          draft={draft}
          update={update}
          catalog={catalog}
          catalogLoading={catalogLoading}
          problems={problems}
          notEnforced={notEnforced}
        />
      )}

      {legacy && <LegacyReplicasNote legacy={legacy} />}

      {count === 0 ? (
        <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          No nodepools: each cluster adds its own.
        </div>
      ) : (
        <ol className="space-y-4" aria-label="Nodepools">
          {draft.keys.map((key, index) => (
            <NodepoolCard
              key={key}
              index={index}
              draft={draft}
              update={update}
              catalog={catalog}
              catalogLoading={catalogLoading}
              defaults={defaults}
              schema={schema}
              problems={problems}
              configProblems={configProblems}
              notEnforced={notEnforced}
              canRemove={!rule || count > 1}
            />
          ))}
        </ol>
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button type="button" variant="outline" onClick={() => update((d) => keepTuningRule(addNodepool(d, defaults, defaultHardware(catalog))))}>
          <Plus /> Add nodepool
        </Button>
        <p className="text-xs text-muted-foreground">
          <DefaultsNote catalog={catalog} rule={rule} tuning={isTuningRule(draft)} defaults={defaults} />
        </p>
      </div>
    </div>
  );
}

function NodepoolCard({
  index,
  draft,
  update,
  catalog,
  catalogLoading,
  defaults,
  schema,
  problems,
  configProblems,
  notEnforced,
  canRemove,
}: {
  index: number;
  draft: FlavorDraft;
  update: Update;
  catalog: MachineConfigs | undefined;
  catalogLoading: boolean;
  defaults: ConfigEntry[];
  schema: TemplateField[];
  problems: (path: string, options?: { deeper?: boolean }) => string[];
  configProblems: (path: string) => Record<number, string[]>;
  notEnforced: (path: string) => string | undefined;
  canRemove: boolean;
}) {
  const pool = nodepoolValues(draft, index);
  const rule = configsMode(draft) === "rule";
  const title = `Nodepool ${index + 1}`;
  const configsPath = nodepoolPath(index, "configs");
  const labelsPath = nodepoolPath(index, "node_labels");
  const entries = poolConfigs(draft, index);
  const others = otherPoolInputs(schema, pool);
  const [moreOpen, setMoreOpen] = useState(() => others.some((o) => pool[o.name] !== undefined));
  const setValue = (key: string, value: unknown) => update((d) => setNodepoolValue(d, index, key, value));
  const setLock = (path: string, locked: boolean) => update((d) => setLocked(d, path, locked));
  const hardware = hardwareOf(entries);
  const configsLocked = isLocked(draft, configsPath);

  return (
    <NodepoolFrame index={index} draft={draft} canRemove={canRemove} onRemove={() => update((d) => removeNodepool(d, index))}>
      <div className="space-y-6 p-4">
        <NameField index={index} draft={draft} update={update} problems={problems} />
        <NodeTypeField index={index} draft={draft} update={update} problems={problems} />
        {rule ? (
          <ValueField
            path={configsPath}
            label="Network hardware"
            empty={!hardware}
            problems={problems(configsPath, { deeper: true })}
            hint="A preset: a cluster may choose other hardware for this nodepool."
            labelsInput={false}
          >
            {({ invalid }) => (
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <Network className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                  <Combobox
                    className="w-56"
                    options={hardwareOptions(catalog, hardware)}
                    value={hardware}
                    onValueChange={(hw) => update((d) => setPoolHardware(d, index, hw))}
                    placeholder={catalogLoading ? "Loading hardware types…" : "Choose hardware…"}
                    searchPlaceholder="Search hardware types…"
                    emptyMessage="No hardware type matches."
                    disabled={catalogLoading}
                    aria-label={`${title} network hardware`}
                    aria-invalid={invalid}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  Gets the rule&apos;s configs:{" "}
                  <span className="font-mono text-foreground/80">
                    {entries.map((e) => (isNetworkEntry(e) ? `${NETWORK_CONFIG}${e.hardware ? ` (${e.hardware})` : ""}` : e.name)).join(", ") || "none"}
                  </span>
                </p>
              </div>
            )}
          </ValueField>
        ) : (
          <ValueField
            path={configsPath}
            label="Machine configs"
            locked={configsLocked}
            onLockedChange={(locked) => setLock(configsPath, locked)}
            notEnforced={notEnforced(configsPath)}
            empty={pool.configs === undefined}
            problems={problems(configsPath)}
            labelsInput={false}
          >
            {() => (
              <div className="space-y-2">
                <ConfigListEditor
                  entries={entries}
                  onChange={(next) => setValue("configs", next.length === 0 && !configsLocked ? undefined : next)}
                  catalog={catalog}
                  loading={catalogLoading}
                  problems={configProblems(configsPath)}
                  label={`${title} machine configs`}
                  hideLabel
                  testId={`nodepool-${index}-configs`}
                />
                {entries.length === 0 && defaults.length > 0 && (
                  <Button type="button" variant="link" size="sm" className="h-auto px-0" onClick={() => setValue("configs", defaults)}>
                    Use the defaults ({names(defaults)})
                  </Button>
                )}
              </div>
            )}
          </ValueField>
        )}

        <ValueField
          path={labelsPath}
          label="Node labels"
          locked={isLocked(draft, labelsPath)}
          onLockedChange={(locked) => setLock(labelsPath, locked)}
          notEnforced={notEnforced(labelsPath)}
          empty={pool.node_labels === undefined}
          problems={problems(labelsPath, { deeper: true })}
          labelsInput={false}
        >
          {({ inputId, describedBy, invalid }) => (
            <NodeLabelsEditor
              id={inputId}
              describedBy={describedBy}
              invalid={invalid}
              label={`${title} node labels`}
              value={pool.node_labels}
              onChange={(labels) => setValue("node_labels", labels ?? (isLocked(draft, labelsPath) ? {} : undefined))}
            />
          )}
        </ValueField>

        <TuningField index={index} draft={draft} update={update} problems={problems} notEnforced={notEnforced} />
        <PolicyField index={index} draft={draft} update={update} schema={schema} problems={problems} notEnforced={notEnforced} />

        {others.length > 0 && (
          <div className="space-y-3">
            <button
              type="button"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((v) => !v)}
              className="flex items-center gap-1.5 text-[13px] font-medium"
            >
              <ChevronRight
                aria-hidden
                className={cn("h-4 w-4 text-muted-foreground transition-transform duration-200", moreOpen && "rotate-90")}
              />
              Other inputs
              <span className="font-normal text-muted-foreground">· {others.map((o) => o.name).join(", ")}, presets only</span>
            </button>
            {moreOpen && (
              <div className="grid gap-x-5 gap-y-4 pl-6 sm:grid-cols-2">
                {others.map((input) =>
                  input.name === INFRA_ENVS_INPUT ? (
                    <InfraEnvsPreset
                      key={input.name}
                      index={index}
                      own={pool.infra_env}
                      value={pool[input.name]}
                      onChange={(v) => setValue(input.name, v)}
                      problems={problems(nodepoolPath(index, input.name), { deeper: true })}
                    />
                  ) : (
                    <PresetInput
                      key={input.name}
                      input={input}
                      path={nodepoolPath(index, input.name)}
                      value={pool[input.name]}
                      onChange={(v) => setValue(input.name, v)}
                      problems={problems(nodepoolPath(index, input.name), { deeper: true })}
                    />
                  )
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </NodepoolFrame>
  );
}

