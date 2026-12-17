"use client";

import { ChevronRight, TriangleAlert } from "lucide-react";
import { ReplicasStepper } from "@/components/clusters/scale/replicas-stepper";
import { ZoneAgents } from "@/components/clusters/zone-split-note";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { uncheckedWhy } from "@/lib/node-type-choices";
import { isUnzoned, parseInfraEnvName, zoneLabel } from "@/lib/node-types";
import { composeName, SUFFIX_INPUT } from "@/lib/nodepool-names";
import { cn, plural } from "@/lib/utils";
import { setZoneReplicas, zoneBase, zoneCounts } from "@/lib/zone-form";
import { ZONE_LABEL } from "@/lib/zone-labels";
import { supplyFor, supplyLine, zoneStatuses, type ZoneFill, type ZoneStatus } from "@/lib/zone-supply";
import type { MceZones, NodeType, NodeTypeZone, ServerSupply } from "@/types";

/** What the rows read beside the nodepool: the MCE's zones, server-scan's servers, the cluster's needs, and how to change the pool. */
export interface ZoneRowsContext {
  mceZones: MceZones | null | undefined;
  /** server-scan's servers at the MCE's site; `undefined` while it is read. */
  supply: ServerSupply | null | undefined;
  /** The cluster's nodes of each node type, zone by zone (`clusterNeeds`). */
  needs: ReadonlyMap<string, ReadonlyMap<string | null, number>>;
  setPool: (index: number, pool: Record<string, unknown>) => void;
}

const DOT: Record<ZoneFill, string> = {
  covered: "bg-status-ready",
  short: "bg-status-error",
  unknown: "bg-muted-foreground/35",
};
const FILL_WORDS: Record<ZoneFill, string> = {
  covered: "enough available servers",
  short: "short of available servers",
  unknown: "not read",
};
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** A zone's dot: green, amber, red or grey, its reason in a tooltip on hover and focus, and its words for a screen reader. */
function ZoneDot({ zone, status, testId }: { zone: string; status: ZoneStatus; testId: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span />}
        tabIndex={0}
        role="img"
        aria-label={`${zone}: ${FILL_WORDS[status.fill]}. ${status.reason}`}
        data-testid={testId}
        data-fill={status.fill}
        className="inline-flex size-6 shrink-0 cursor-default items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span aria-hidden className={cn("size-2.5 rounded-full", DOT[status.fill])} />
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-xs text-left leading-snug">
        {status.reason}
      </TooltipContent>
    </Tooltip>
  );
}

/** One zone's NodePool, as day1 writes it: its name, its InfraEnv, its zone's selector and label, and what was not checked. */
function NodePoolLine({ index, type, zone, suffix, mceZones, count }: {
  index: number; type: NodeType; zone: NodeTypeZone; suffix: string; mceZones: MceZones | null | undefined; count: number | null;
}) {
  const key = zoneBase(type, zone);
  const labelled = zone.zone && (type.zone_label || parseInfraEnvName(zone.infra_env)) ? zone.zone : null;
  return (
    <li className="space-y-0.5" data-testid={`nodepool-${index}-nodepool-${key}`}>
      <p className="break-all">
        <span className="font-mono text-foreground">{composeName(key, suffix)}</span> on InfraEnv{" "}
        <span className="font-mono">{zone.infra_env}</span>
        {type.zone_label && zone.zone && (
          <>, taking its Agents labelled <span className="font-mono">{ZONE_LABEL}={zone.zone}</span></>
        )}
        {labelled && (
          <>; its Nodes labelled zone <span className="font-mono">{labelled}</span></>
        )}
        {count === 0 && (
          <span className="text-muted-foreground/80" data-testid={`nodepool-${index}-nodepool-${key}-none`}> · at 0: not written</span>
        )}
      </p>
      {zone.agents && <ZoneAgents testId={`nodepool-${index}-zone-${key}-agents`} zone={zone.zone} agents={zone.agents} replicas={null} />}
      {!zone.confirmed && (
        <p className="italic text-muted-foreground/80" data-testid={`nodepool-${index}-zone-${key}-unchecked`}>
          Not checked on the MCE: {uncheckedWhy(mceZones)}.
        </p>
      )}
    </li>
  );
}

/** The NodePools behind the rows, folded away: names, InfraEnvs and selectors are Wingman's business, shown on request. */
function NodePoolsDisclosure({ index, group, type, suffix, mceZones, counts }: {
  index: number; group: string; type: NodeType; suffix: string; mceZones: MceZones | null | undefined; counts: (number | null)[];
}) {
  const unzoned = type.unzoned_agents ?? 0;
  return (
    <Collapsible>
      <CollapsibleTrigger
        className="group/names -ml-1 inline-flex min-h-8 items-center gap-1 rounded-md px-1 text-xs font-medium text-muted-foreground hover:text-foreground"
        data-testid={`${group}-nodepools-toggle`}
      >
        <ChevronRight
          aria-hidden
          className="size-3.5 transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] group-data-[panel-open]/names:rotate-90 motion-reduce:transition-none"
        />
        The NodePools Wingman writes
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <div className="space-y-1.5 pt-1 pl-5 text-xs text-muted-foreground" data-testid={`${group}-nodepools`}>
          <ul className="space-y-1">
            {type.zones.map((zone, j) => (
              <NodePoolLine key={zoneBase(type, zone)} index={index} type={type} zone={zone} suffix={suffix} mceZones={mceZones} count={counts[j]} />
            ))}
          </ul>
          {unzoned > 0 && (
            <p data-testid={`${group}-unzoned`}>
              {plural(unzoned, "Agent")} of {type.zones[0]?.infra_env} {unzoned === 1 ? "carries" : "carry"} no zone label: no NodePool takes{" "}
              {unzoned === 1 ? "it" : "them"}.
            </p>
          )}
          <p>
            Each has this nodepool&apos;s configuration. A zone at 0 writes no NodePool: raising it later in Edit cluster adds one.
          </p>
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/**
 * A logical nodepool's zones (ADR-0072, ADR-0073; the 2026-12-03 amendment):
 * one compact row per zone with its nodes (a stepper, 0 allowed, one at least
 * in all), its available servers (the free Agents in the zone's InfraEnv on
 * the MCE, herzi's buffer, used ones left out) and a dot saying whether they cover its nodes; a
 * footer with the
 * nodepool's nodes and server-scan's servers of the node type at the site;
 * the NodePools themselves behind a disclosure.
 */
export function ZoneRows({ index, pool, type, context, problem, group = `nodepool-${index}`, named = false }: {
  index: number;
  pool: Record<string, unknown>;
  type: NodeType;
  context: ZoneRowsContext;
  problem: string | undefined;
  /** The test ids' prefix: another node type of the nodepool has its own (ADR-0075). */
  group?: string;
  /** Name the node type in each stepper and the table's label: the nodepool spans several. */
  named?: boolean;
}) {
  const counts = zoneCounts(pool, type);
  const total = counts.reduce<number>((sum, c) => sum + (c ?? 0), 0);
  const unzoned = type.zones.find((z) => isUnzoned(z.infra_env));
  const view = supplyFor(type, context.supply);
  const statuses = zoneStatuses(type, context.needs.get(type.name) ?? new Map());
  const set = (key: string, value: number) => context.setPool(index, setZoneReplicas(pool, key, Number.isNaN(value) ? "" : value));
  return (
    <div className="max-w-xl space-y-2" role="group" aria-label={`Nodepool ${index + 1}${named ? ` ${type.name}` : ""}: nodes per zone`} data-testid={`${group}-zones`}>
      <div className="w-fit max-w-full overflow-hidden rounded-xl border bg-muted/20">
      <table className="w-full border-separate border-spacing-0 text-sm">
        <caption className="sr-only">Nodes in each zone, its available servers, and whether they cover it</caption>
        <thead>
          <tr className="text-left text-[11px] font-medium uppercase tracking-wide text-muted-foreground [&>th]:px-3 [&>th]:pt-2 [&>th]:pb-1">
            <th scope="col" className="w-16 font-medium">Zone</th>
            <th scope="col" className="font-medium">Nodes</th>
            <th
              scope="col"
              className="whitespace-nowrap text-right font-medium"
              title="The free Agents in the zone's InfraEnv on the MCE (herzi's buffer), never one herzi labelled used (redbull.io/claimed)"
            >
              Available servers
            </th>
            <th scope="col" className="w-full"><span className="sr-only">Enough</span></th>
          </tr>
        </thead>
        <tbody>
          {type.zones.map((zone, j) => {
            const key = zoneBase(type, zone);
            const name = zoneLabel(zone.zone, zone.infra_env);
            return (
              <tr key={key} className="[&>*]:border-t [&>*]:border-border/60 [&>*]:px-3 [&>*]:py-1.5" data-testid={`nodepool-${index}-zone-${key}`}>
                <th scope="row" className="text-left font-mono text-sm font-medium">{name}</th>
                <td>
                  <ReplicasStepper
                    name={`nodepool ${index + 1}${named ? ` ${type.name}` : ""} in ${name}`}
                    value={counts[j] ?? NaN}
                    onValue={(value) => set(key, value)}
                    disabled={false}
                    changed={false}
                  />
                </td>
                <td className="text-right font-mono tabular-nums" data-testid={`nodepool-${index}-zone-${key}-available`}>
                  {zone.spares ?? <span title="Not read: live status is off, or the MCE's Agents could not be listed">—</span>}
                  <span className="sr-only"> available servers</span>
                </td>
                <td>
                  <ZoneDot zone={name} status={statuses[j]} testId={`nodepool-${index}-zone-${key}-fill`} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="flex flex-wrap items-baseline gap-x-1.5 border-t border-border/60 px-3 py-2 text-xs text-muted-foreground" data-testid={`${group}-zones-total`}>
        <span className="font-medium text-foreground">
          {plural(total, "node")} in {plural(type.zones.filter((z) => z.zone).length, "zone")}
          {unzoned && <> and on <span className="font-mono">{unzoned.infra_env}</span></>}
        </span>
        <span aria-hidden>·</span>
        <span data-testid={`${group}-supply`}>{supplyLine(view)}</span>
      </p>
      </div>
      {type.zone_label && (
        <p className="flex items-start gap-1.5 text-xs text-status-warning-fg" data-testid={`${group}-herzi`}>
          <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
          herzi orders no server for {type.zones[0]?.infra_env} while a NodePool selects one of its zones.
        </p>
      )}
      <NodePoolsDisclosure index={index} group={group} type={type} suffix={text(pool[SUFFIX_INPUT])} mceZones={context.mceZones} counts={counts} />
      {problem && (
        <p role="alert" className="text-xs text-destructive" data-testid={`${group}-zones-problem`}>
          {problem}
        </p>
      )}
    </div>
  );
}
