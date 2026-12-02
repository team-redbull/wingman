"use client";

import { AlertTriangle } from "lucide-react";
import { uncheckedInfraEnvs, uncheckedWhy } from "@/lib/node-type-choices";
import { plural } from "@/lib/utils";
import type { MceZones, NodeType } from "@/types";

/**
 * The create review's warning (ADR-0072's 2026-12-02 amendment): the
 * InfraEnvs the new cluster's NodePools draw from that no hub was seen to
 * have, since day1 did not read the MCE. A NodePool on an InfraEnv the MCE
 * lacks waits for Agents forever, so the person checks before Create; it
 * stops nothing. Nothing with the hub's list: every InfraEnv is the MCE's.
 */
export function UncheckedInfraEnvs({ nodepools, nodeTypes, zones, mce }: {
  nodepools: unknown;
  nodeTypes: readonly NodeType[] | undefined;
  zones: MceZones | null | undefined;
  mce: string;
}) {
  const unchecked = uncheckedInfraEnvs(nodepools, nodeTypes, zones);
  if (unchecked.length === 0) return null;
  return (
    <div
      role="note"
      className="rounded-lg border border-status-warning/30 bg-status-warning/5 px-3.5 py-3 text-xs text-status-warning-fg space-y-1.5 font-sans"
      data-testid="unchecked-infra-envs"
    >
      <p className="flex items-center gap-1.5 font-medium">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
        {plural(unchecked.length, "InfraEnv")} not checked on {mce}: {uncheckedWhy(zones)}
      </p>
      <ul className="flex flex-wrap gap-1.5">
        {unchecked.map((name) => (
          <li key={name} className="rounded border border-status-warning/30 bg-background px-1.5 py-0.5 font-mono text-[11px] text-foreground">
            {name}
          </li>
        ))}
      </ul>
      <p>
        A NodePool on an InfraEnv the MCE does not have waits for Agents forever. Make sure {mce} has each before you confirm;
        a zone you do not want can be set to 0 replicas.
      </p>
    </div>
  );
}
