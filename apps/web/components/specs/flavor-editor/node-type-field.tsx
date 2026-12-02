"use client";

import { useQuery } from "@tanstack/react-query";
import { Autocomplete } from "@/components/ui/autocomplete";
import { Button } from "@/components/ui/button";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { describeFleetNodeType, isNodeTypeName, nodeTypeOf, placedLabel } from "@/lib/node-types";
import { cn } from "@/lib/utils";
import { inputCls, ValueField } from "./controls";
import { nodepoolPath, nodepoolValues, setNodepoolValue, type FlavorDraft } from "./model";

type Update = (change: (draft: FlavorDraft) => FlavorDraft) => void;

const NODE_TYPE = "node_type";
const LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;

/** Why a typed node type cannot be preset; `null` when it can (or is none). Day1 checks it again at save. */
function nodeTypeProblem(value: string): string | null {
  if (!value) return null;
  if (!LABEL.test(value) || value.length > 63) return "Lowercase letters, digits and '-', like c200-mtl";
  const own = nodeTypeOf(value);
  return own !== value ? `${value} is an InfraEnv, node type ${own} in one zone: preset ${own}` : null;
}

/** The node types the fleet's Customer MCEs have (`GET /node-types`), as suggestions; none when they cannot be read. */
function useFleetNodeTypes() {
  const { data } = useQuery({
    queryKey: day1Keys.fleet.fleetNodeTypes,
    queryFn: () => day1Api.fleet.fleetNodeTypes(),
    staleTime: 60_000,
    retry: false,
  });
  return (data ?? []).map((type) => ({ value: type.name, description: describeFleetNodeType(type) }));
}

/** What a create does with the preset: a NodePool per zone, or one on that InfraEnv off the convention. */
function AtCreate({ index, value }: { index: number; value: string }) {
  const off = value !== "" && !isNodeTypeName(value);
  return (
    <p className="text-xs text-muted-foreground" data-testid={`nodepool-${index}-node-type-zones`}>
      {off ? (
        <>
          Off the naming convention (<span className="font-mono">&lt;flavor&gt;-&lt;mtl|kv&lt;cpu&gt;&gt;</span>): at create, one
          NodePool on InfraEnv <span className="font-mono">{value}</span>.
        </>
      ) : (
        "At create, one NodePool per zone of the chosen MCE."
      )}
    </p>
  );
}

/**
 * A flavor nodepool's node type (ADR-0072): a preset, the kind of server
 * (`c200-mtl`), never a zone, typed or picked from the node types the fleet
 * has (ADR-0072's 2026-12-02 amendment; one not in use yet may be typed). A
 * cluster of the flavor gets a NodePool of it in every zone its MCE has it in,
 * each with this nodepool's configuration, and sets each zone's replicas (they
 * start at this nodepool's). A flavor saved with an InfraEnv instead (one zone)
 * offers to preset that InfraEnv's node type.
 */
export function NodeTypeField({ index, draft, update, problems }: {
  index: number;
  draft: FlavorDraft;
  update: Update;
  problems: (path: string, options?: { deeper?: boolean }) => string[];
}) {
  const suggestions = useFleetNodeTypes();
  const pool = nodepoolValues(draft, index);
  const path = nodepoolPath(index, NODE_TYPE);
  const value = typeof pool[NODE_TYPE] === "string" ? (pool[NODE_TYPE] as string) : "";
  const older = typeof pool.infra_env === "string" && pool.infra_env ? pool.infra_env : null;
  const own = nodeTypeProblem(value.trim());
  const set = (next: string | undefined) => update((d) => setNodepoolValue(d, index, NODE_TYPE, next));
  const presetType = (name: string) => update((d) => setNodepoolValue(setNodepoolValue(d, index, "infra_env", undefined), index, NODE_TYPE, name));
  return (
    <ValueField
      path={path}
      label="Node type"
      empty={value === ""}
      problems={[...problems(path, { deeper: true }), ...(own ? [own] : [])]}
      hint="A preset: each cluster gets one NodePool of it in every zone its MCE has, all with this nodepool's configuration, and sets each zone's replicas (they start at this nodepool's). A cluster may pick another. The suggestions are the node types the fleet's MCEs have; type one not in use yet."
      className="max-w-md"
    >
      {({ inputId, describedBy, invalid }) => (
        <div className="space-y-1.5">
          <Autocomplete
            id={inputId}
            aria-describedby={describedBy}
            aria-invalid={invalid}
            className={cn(inputCls, "w-56 font-mono")}
            placeholder={older ? nodeTypeOf(older) : "e.g. c200-mtl"}
            autoComplete="off"
            spellCheck={false}
            value={value}
            onValueChange={(next) => set(next.trim() === "" ? undefined : next)}
            suggestions={suggestions}
            data-testid={`nodepool-${index}-node-type`}
          />
          {!own && (value || !older) && <AtCreate index={index} value={value.trim()} />}
          {older && !value && (
            <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground" data-testid={`nodepool-${index}-older-infra-env`}>
              <span>
                Presets one InfraEnv, <span className="font-mono">{placedLabel(older)}</span>: a cluster gets one NodePool, in that zone.
              </span>
              <Button type="button" variant="link" size="sm" className="h-auto px-0" onClick={() => presetType(nodeTypeOf(older))}>
                Preset node type {nodeTypeOf(older)} instead
              </Button>
            </p>
          )}
        </div>
      )}
    </ValueField>
  );
}
