"use client";

import { TriangleAlert } from "lucide-react";
import { uncheckedWhy } from "@/lib/node-type-choices";
import { parseInfraEnvName } from "@/lib/node-types";
import { plural } from "@/lib/utils";
import { ZONE_LABEL } from "@/lib/zone-labels";
import type { AgentCount, MceZones, NodeType } from "@/types";

/**
 * A node type off the naming convention split by its Agents' zone labels
 * (ADR-0073, `DAY1_ZONE_LABEL_SPLIT`, the hub read): every zone's NodePool is
 * on the one InfraEnv and takes only the Agents labelled with its zone. Says
 * so, how many Agents carry no zone, and that herzi does not accept such a
 * selector yet.
 */
export function ZoneSplitNote({ index, type }: { index: number; type: NodeType }) {
  const infraEnv = type.zones[0]?.infra_env ?? type.name;
  const where = type.zones.map((z) => z.zone).join(", ");
  const unzoned = type.unzoned_agents ?? 0;
  return (
    <div className="space-y-0.5 text-xs text-muted-foreground" data-testid={`nodepool-${index}-zone-split`}>
      <p>
        In {plural(type.zones.length, "zone")} by Agent label ({where}): one NodePool each on InfraEnv{" "}
        <span className="font-mono text-foreground">{infraEnv}</span>, taking only its Agents labelled {ZONE_LABEL}=&lt;zone&gt;,
        every one with this nodepool&apos;s configuration and its zone on its Nodes. Set each zone&apos;s replicas below.
      </p>
      {unzoned > 0 && (
        <p data-testid={`nodepool-${index}-unzoned`}>
          {plural(unzoned, "Agent")} of {infraEnv} {unzoned === 1 ? "carries" : "carry"} no zone label: no NodePool takes {unzoned === 1 ? "it" : "them"}.
        </p>
      )}
      <p className="text-status-warning" data-testid={`nodepool-${index}-herzi`}>
        herzi does not accept a zone in a NodePool&apos;s selector yet: while one is on {infraEnv}, it orders no server for it.
      </p>
    </div>
  );
}

/**
 * Why a node type off the convention is one NodePool although the split is on
 * (ADR-0073): the MCE was not read, or none of its Agents carries a zone.
 * `null` when the split is off (nothing changes there) or it is not one.
 */
export function OneNodePoolWhy({ index, type, mceZones }: { index: number; type: NodeType; mceZones: MceZones | null | undefined }) {
  if (!mceZones?.zone_label_split || type.zone_label || type.zones.length !== 1) return null;
  const infraEnv = type.zones[0].infra_env;
  if (parseInfraEnvName(infraEnv)) return null;
  const unzoned = type.unzoned_agents;
  const why =
    mceZones.source !== "hub"
      ? `splitting it by its Agents' zones needs the MCE read, and ${uncheckedWhy(mceZones)}`
      : unzoned === null || unzoned === undefined
        ? "its Agents were not counted"
        : unzoned === 0
          ? "it has no Agent yet"
          : `none of its ${plural(unzoned, "Agent")} carries ${ZONE_LABEL}`;
  return (
    <p className="text-xs text-muted-foreground" data-testid={`nodepool-${index}-one-nodepool-why`}>
      One NodePool on the whole InfraEnv: {why}.
    </p>
  );
}

/** A zone's Agents (ADR-0073): how many carry it, free and bound, and a warning when its replicas outgrow the free ones. */
export function ZoneAgents({ testId, zone, agents, replicas }: { testId: string; zone: string | null; agents: AgentCount; replicas: number | null }) {
  const short = replicas !== null && replicas > agents.free;
  return (
    <span className="flex flex-wrap items-center gap-x-1 text-[11px] text-muted-foreground" data-testid={testId}>
      <span>
        {plural(agents.total, "Agent")} in {zone ?? "this zone"} · {agents.free} free · {agents.bound} bound
      </span>
      {short && (
        <span className="inline-flex items-center gap-0.5 text-status-warning" data-testid={`${testId}-short`}>
          <TriangleAlert className="h-3 w-3" aria-hidden />
          {agents.total === 0 ? "no Agent carries this zone" : `${replicas} needed, ${agents.free} free`}: the NodePool waits for Agents
        </span>
      )}
    </span>
  );
}
