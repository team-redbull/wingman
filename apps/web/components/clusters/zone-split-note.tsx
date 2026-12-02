"use client";

import { TriangleAlert } from "lucide-react";
import { uncheckedWhy } from "@/lib/node-type-choices";
import { parseInfraEnvName } from "@/lib/node-types";
import { plural } from "@/lib/utils";
import { ZONE_LABEL } from "@/lib/zone-labels";
import type { AgentCount, MceZones, NodeType } from "@/types";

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
