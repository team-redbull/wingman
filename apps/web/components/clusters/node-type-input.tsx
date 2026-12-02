"use client";

import type { ReactNode } from "react";
import { Info, Layers } from "lucide-react";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { fieldInputClassName, type FieldInputContext, type FormValues } from "@/components/clusters/dynamic-variable-form";
import { takesTyped, typeable, typedNodeType, uncheckedWhy } from "@/lib/node-type-choices";
import { describeNodeType, isNodeTypeName, nodeTypeFor, parseInfraEnvName, placedLabel, zoneLabel } from "@/lib/node-types";
import { composeName, SUFFIX_INPUT } from "@/lib/nodepool-names";
import { cn, plural } from "@/lib/utils";
import { ZONE_LABEL } from "@/lib/zone-labels";
import {
  NODE_TYPE, chooseNodeType, formPools, listedType, setZoneReplicas, spreadOverZones, spreadType, zoneBase, zoneCounts, zoneValue,
} from "@/lib/zone-form";
import { OneNodePoolWhy, ZoneAgents, ZoneSplitNote } from "@/components/clusters/zone-split-note";
import type { MceZones, NodeType } from "@/types";

/** What the create form knows of the MCE's node types and of each nodepool's sizing. */
export interface ZoneContext {
  /**
   * The MCE's node types, with each nodepool's own the list lacks (`withTyped`);
   * `undefined` before an MCE is read.
   */
  nodeTypes: NodeType[] | undefined;
  /** The MCE's zones and where day1 read them (ADR-0072's 2026-12-02 amendment); `null` when day1 did not say. */
  mceZones: MceZones | null | undefined;
  loading: boolean;
  /** Why a nodepool's replicas are the same in every zone (its ratio, its lock); `null` when each zone is set apart. */
  fixed: (index: number) => string | null;
  /** Replace nodepool `index` of the form. */
  setPool: (index: number, pool: Record<string, unknown>) => void;
  /** `zoneProblems`: a node type the MCE lacks, a zone's replicas, no replica at all. */
  problems: Readonly<Record<number, string>>;
}

const POOL_PATH = /^nodepools\[(\d+)\]\.(infra_env|replicas)$/;
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/**
 * The create form's node type and replicas per zone (ADR-0072): at a
 * nodepool's `infra_env`, the **Node type** picker (disabled until Wingman picks
 * the MCE), and at its `replicas`, one input per zone of that node type.
 * `undefined` for any other field, and for a nodepool's replicas while it is
 * one NodePool.
 */
export function zoneCreateInput(context: FieldInputContext, form: FormValues, zones: ZoneContext): ReactNode | undefined {
  const match = POOL_PATH.exec(context.path);
  if (!match) return undefined;
  const index = Number(match[1]);
  const pool = formPools(form)[index] ?? {};
  if (match[2] === "replicas") {
    const type = spreadType(pool, zones.nodeTypes);
    return type ? <ZoneReplicas index={index} pool={pool} type={type} zones={zones} locked={context.locked} /> : undefined;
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

/** What the picked node type gives, or an older flavor's one InfraEnv with the way to spread it. */
function ZonesNote({ index, pool, zones }: { index: number; pool: Record<string, unknown>; zones: ZoneContext }) {
  const type = listedType(pool, zones.nodeTypes);
  const own = text(pool.infra_env);
  if (type?.zone_label && type.zones.length > 0) return <ZoneSplitNote index={index} type={type} />;
  if (type && type.zones.length > 0) {
    const where = type.zones.map((z) => zoneLabel(z.zone)).join(", ");
    const checked = type.zones.every((z) => z.confirmed);
    const first = type.zones[0];
    const labelled = first.zone && parseInfraEnvName(first.infra_env) ? `, its Nodes labelled ${ZONE_LABEL}=${first.zone}` : "";
    return (
      <>
      <p className="text-xs text-muted-foreground" data-testid={`nodepool-${index}-zones-note`}>
        {type.zones.length > 1 ? (
          <>
            In {plural(type.zones.length, "zone")}{checked ? " on this MCE" : ""} ({where}): one NodePool in each, every one with this
            nodepool&apos;s configuration and its own zone on its Nodes ({ZONE_LABEL}). Set each zone&apos;s replicas below.
          </>
        ) : checked ? (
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
          ? `Each gets one NodePool in every zone of ${zones.site ?? "the site"} (${where}), on InfraEnv <node type>-<zone>.`
          : "No zone is known for this site: type a node type with its zone, like c200-mtl-az1."}
      </span>
    </p>
  );
}

/**
 * One replicas input per zone, each with its InfraEnv and NodePool; read-only
 * under a ratio or a lock. A zone by Agent label (ADR-0073) is keyed and named
 * `<InfraEnv>-<zone>` and says how many Agents carry it.
 */
function ZoneReplicas({ index, pool, type, zones, locked }: {
  index: number; pool: Record<string, unknown>; type: NodeType; zones: ZoneContext; locked: boolean;
}) {
  const why = zones.fixed(index) ?? (locked ? "locked by the flavor" : null);
  const counts = zoneCounts(pool, type, why !== null);
  const suffix = text(pool[SUFFIX_INPUT]);
  const total = counts.reduce<number>((sum, c) => sum + (c ?? 0), 0);
  const problem = zones.problems[index];
  return (
    <div className="space-y-2" role="group" aria-label={`Nodepool ${index + 1} replicas per zone`} data-testid={`nodepool-${index}-zones`}>
      <ul className="divide-y rounded-lg border">
        {type.zones.map((zone, j) => {
          const key = zoneBase(type, zone);
          const value = zoneValue(pool, key, why !== null);
          const name = composeName(key, suffix);
          return (
            <li key={key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2" data-testid={`nodepool-${index}-zone-${key}`}>
              <span className="w-16 shrink-0 font-mono text-sm font-medium">{zoneLabel(zone.zone)}</span>
              <input
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                readOnly={why !== null}
                className={cn(fieldInputClassName, "w-24 font-mono tabular-nums", why !== null && "bg-muted/30 text-muted-foreground")}
                value={value === undefined || value === null ? "" : String(value)}
                aria-label={`Nodepool ${index + 1} replicas in ${zoneLabel(zone.zone)}`}
                onChange={(e) => zones.setPool(index, setZoneReplicas(pool, key, e.target.value === "" ? "" : Number(e.target.value)))}
              />
              <span className="min-w-0 break-all font-mono text-[11px] text-muted-foreground" title={name === zone.infra_env ? "This zone's InfraEnv, and its NodePool's name" : "This zone's InfraEnv"}>
                {zone.infra_env}
                {name !== zone.infra_env && <span title="This zone's NodePool"> → NodePool {name}</span>}
              </span>
              {zone.agents && <ZoneAgents testId={`nodepool-${index}-zone-${key}-agents`} zone={zone.zone} agents={zone.agents} replicas={counts[j]} />}
              {!zone.confirmed && (
                <span className="text-[11px] text-muted-foreground/80 italic" data-testid={`nodepool-${index}-zone-${key}-unchecked`}>
                  not checked on the MCE: {uncheckedWhy(zones.mceZones)}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-muted-foreground" data-testid={`nodepool-${index}-zones-total`}>
        <Layers className="mr-1 inline h-3.5 w-3.5 align-[-2px]" aria-hidden />
        {plural(total, "node")} in {plural(type.zones.length, "NodePool")}
        {why ? `; every zone the same: ${why}` : "; a zone may have 0, and keeps its NodePool"}.
      </p>
      <ProblemLine problem={problem && !/node type/.test(problem) ? problem : undefined} testId={`nodepool-${index}-zones-problem`} />
    </div>
  );
}
