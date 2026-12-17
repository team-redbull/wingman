"use client";

import type { ReactNode } from "react";
import { Info } from "lucide-react";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import type { FieldInputContext, FormValues } from "@/components/clusters/dynamic-variable-form";
import { takesTyped, typeable, typedNodeType, uncheckedWhy } from "@/lib/node-type-choices";
import { describeNodeType, isNodeTypeName, nodeTypeFor, parseInfraEnvName, placedLabel, zoneLabel } from "@/lib/node-types";
import { ZONE_LABEL } from "@/lib/zone-labels";
import { NODE_TYPE, chooseNodeType, formPools, listedType, rowTypes, spreadOverZones } from "@/lib/zone-form";
import { OneNodePoolWhy } from "@/components/clusters/zone-split-note";
import { AddNodeType, NodeTypeRows } from "@/components/clusters/node-type-rows";
import type { ZoneRowsContext } from "@/components/clusters/zone-rows";
import type { MceZones, NodeType } from "@/types";

/** What the create form knows of the MCE's node types, server-scan's servers and the cluster's needs. */
export interface ZoneContext extends ZoneRowsContext {
  /**
   * The MCE's node types, with each nodepool's own the list lacks (`withTyped`);
   * `undefined` before an MCE is read.
   */
  nodeTypes: NodeType[] | undefined;
  loading: boolean;
  /** `zoneProblems`: a node type the MCE lacks, a zone's replicas, no replica at all. */
  problems: Readonly<Record<number, string>>;
}

const POOL_PATH = /^nodepools\[(\d+)\]\.(infra_env|replicas)$/;
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/**
 * The create form's node types and nodes per zone (ADR-0072, ADR-0075): at a
 * nodepool's `infra_env`, the **Node type** picker (disabled until Wingman
 * picks the MCE), and at its `replicas`, a row per zone of each node type the
 * nodepool spans (its nodes, available servers and whether they cover it,
 * `ZoneRows`) and **Add node type**. `undefined` for any other field, and for
 * a nodepool's replicas while it is one NodePool (its Add node type is then
 * under the picker).
 */
export function zoneCreateInput(context: FieldInputContext, form: FormValues, zones: ZoneContext): ReactNode | undefined {
  const match = POOL_PATH.exec(context.path);
  if (!match) return undefined;
  const index = Number(match[1]);
  const pool = formPools(form)[index] ?? {};
  if (match[2] === "replicas") {
    const types = rowTypes(pool, zones.nodeTypes);
    const problem = zones.problems[index];
    const shown = problem && !/node type/.test(problem) ? problem : undefined;
    return types ? <NodeTypeRows index={index} pool={pool} types={types} context={zones} problem={shown} /> : undefined;
  }
  return <NodeTypeInput index={index} pool={pool} zones={zones} />;
}

function ProblemLine({ problem, testId }: { problem: string | undefined; testId: string }) {
  if (!problem) return null;
  return (
    <p role="alert" className="text-xs text-destructive" data-testid={testId}>
      {problem}
    </p>
  );
}

/** The node types as options, each said as the convention means it: bare metal or a VM, and its zones. */
const options = (nodeTypes: readonly NodeType[]) =>
  nodeTypes.map((t) => ({ value: t.name, label: t.name, description: describeNodeType(t) }));

/** What a typed name gives: a node type of the convention in every zone, any other name one NodePool on it. */
function typedOption(query: string, mceZones: MceZones | null | undefined): ComboboxOption | null {
  if (!typeable(query)) return null;
  const type = typedNodeType(query, mceZones);
  const where = isNodeTypeName(query)
    ? type.zones.length > 0
      ? `one NodePool in each of ${type.zones.map((z) => z.zone).join(", ")}`
      : "no zone known: type it with its zone"
    : "one NodePool on this InfraEnv";
  return { value: query, label: query, description: `Not listed: ${where}, not checked on the MCE` };
}

/**
 * What a node type in one zone gives, or an older flavor's one InfraEnv with
 * the way to spread it. A node type spread over zones says it in its rows.
 */
function ZonesNote({ index, pool, zones }: { index: number; pool: Record<string, unknown>; zones: ZoneContext }) {
  const type = listedType(pool, zones.nodeTypes);
  const own = text(pool.infra_env);
  if (type && rowTypes(pool, zones.nodeTypes)) return null; // its rows say it
  if (type && type.zones.length > 0) {
    const where = type.zones.map((z) => zoneLabel(z.zone, z.infra_env)).join(", ");
    const checked = type.zones.every((z) => z.confirmed);
    const first = type.zones[0];
    const labelled = first.zone && parseInfraEnvName(first.infra_env) ? `, its Nodes labelled ${ZONE_LABEL}=${first.zone}` : "";
    return (
      <>
      <p className="text-xs text-muted-foreground" data-testid={`nodepool-${index}-zones-note`}>
        {checked ? (
          <>In one zone on this MCE ({where}): one NodePool{labelled}.</>
        ) : (
          <>One NodePool, on InfraEnv <span className="font-mono">{first.infra_env}</span>{labelled}. Not checked on the MCE: {uncheckedWhy(zones.mceZones)}.</>
        )}
      </p>
      <OneNodePoolWhy index={index} type={type} mceZones={zones.mceZones} />
      </>
    );
  }
  const whole = own ? nodeTypeFor(own, zones.nodeTypes) : null;
  if (!own) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground" data-testid={`nodepool-${index}-one-zone`}>
      <span>
        Only <span className="font-mono text-foreground">{placedLabel(own)}</span>: the flavor names this one InfraEnv, so this
        nodepool is one NodePool in that zone.
      </span>
      {whole && whole.zones.length > 1 && (
        <button
          type="button"
          className="rounded font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          onClick={() => zones.setPool(index, spreadOverZones(pool, zones.nodeTypes))}
          data-testid={`nodepool-${index}-spread`}
        >
          Use every zone of {whole.name} ({whole.zones.length})
        </button>
      )}
    </p>
  );
}

/** The node type picker: the MCE's node types, each with its zones; one it does not list may be typed, unless its hub listed them. */
function NodeTypeInput({ index, pool, zones }: { index: number; pool: Record<string, unknown>; zones: ZoneContext }) {
  const own = text(pool.infra_env);
  const picked = text(pool[NODE_TYPE]) || (own ? (nodeTypeFor(own, zones.nodeTypes)?.name ?? own) : "");
  const problem = zones.problems[index];
  const typing = takesTyped(zones.mceZones);
  const unplaced = zones.nodeTypes === undefined && !zones.loading;
  const placeholder = zones.loading
    ? "Loading node types…"
    : unplaced ? "Node types once Wingman picks the MCE…" : typing ? "Select or type a node type, e.g. c200-mtl…" : "Select a node type…";
  const choose = (name: string | null) => {
    const known = zones.nodeTypes ?? [];
    const withName = name && !known.some((t) => t.name === name) ? [...known, typedNodeType(name, zones.mceZones)] : known;
    zones.setPool(index, chooseNodeType(pool, name, withName));
  };
  return (
    <div className="min-w-0 space-y-1.5" data-testid={`nodepool-${index}-node-type`}>
      <Combobox
        size="lg"
        options={options(zones.nodeTypes ?? [])}
        value={picked || null}
        onValueChange={choose}
        disabled={zones.loading || unplaced}
        placeholder={placeholder}
        searchPlaceholder={typing ? "Search or type a node type…" : "Search node types…"}
        emptyMessage={typing ? "No node type matches: type one like c200-mtl." : "No node type matches."}
        typed={typing ? (query) => typedOption(query, zones.mceZones) : undefined}
        aria-label="Node type"
        aria-invalid={problem !== undefined && /node type/.test(problem)}
        data-testid={`infra-env-select-nodepools[${index}].infra_env`}
      />
      <ZonesNote index={index} pool={pool} zones={zones} />
      <ProblemLine problem={problem && /node type/.test(problem) ? problem : undefined} testId={`nodepool-${index}-node-type-problem`} />
      {!rowTypes(pool, zones.nodeTypes) && <AddNodeType index={index} pool={pool} context={zones} />}
    </div>
  );
}

/**
 * Where the node types come from, once for the form: said only when day1
 * did not read the MCE (live status off, or its hub unreadable), with the
 * zones a node type is spread over.
 */
export function NodeTypesSource({ zones }: { zones: MceZones | null | undefined }) {
  if (!zones || zones.source === "hub") return null;
  const where = zones.zones.map((z) => z.zone).join(", ");
  return (
    <p data-testid="node-types-source" className="flex items-start gap-1.5 text-xs text-muted-foreground" title={zones.detail ?? undefined}>
      <Info className="h-3.5 w-3.5 shrink-0 mt-px" aria-hidden />
      <span>
        Node types not checked on the MCE ({uncheckedWhy(zones)}): those its clusters already use, or type one like c200-mtl.{" "}
        {where
          ? `A node type of the convention gets one NodePool in every zone of ${zones.site ?? "the site"} (${where}), on InfraEnv <node type>-<zone>, and a row for its InfraEnv with no zone when its clusters use one; an InfraEnv off the convention that its clusters use stays one NodePool on it.`
          : "No zone is known for this site: type a node type with its zone, like c200-mtl-az1."}
      </span>
    </p>
  );
}
