"use client";

import type { ReactNode } from "react";
import { ShieldAlert, ShieldCheck, TriangleAlert } from "lucide-react";
import type { AddMode } from "@/lib/inventory/start";
import { STILL_REFUSED, bestFirst } from "@/lib/inventory/waiver";
import type { Candidate, MaxHealth } from "@/types/inventory";

function Line({ icon: Icon, tone, children }: { icon: typeof ShieldAlert; tone: string; children: ReactNode }) {
  return (
    <li className="flex gap-2 text-sm">
      <Icon aria-hidden className={`mt-0.5 h-4 w-4 shrink-0 ${tone}`} />
      <span>{children}</span>
    </li>
  );
}

/** Whom a named install's level covers: `this server`, `these 2 servers`, `all 3 servers of this request, the 1 ready too`. */
function whom(total: number, needFix: number): string {
  if (needFix > 0 && needFix < total) return `all ${total} servers of this request, the ${total - needFix} ready too`;
  return total === 1 ? "this server" : `these ${total} servers`;
}

/**
 * The step before an install below HEALTHY (ADR-0057's 3.38.0 and 2026-12-05
 * amendments): for named servers, each chosen one that needs a fix with what
 * server-scan shows wrong; the tier the request accepts (`max_health`, the
 * Max health chosen) and what a pool draw then takes; and what the workflow
 * still refuses. Nothing is sent from here but by the dialog's confirm.
 */
export function InstallWaiverConfirm({
  servers,
  total,
  tier,
  mode,
}: {
  servers: Candidate[];
  total: number;
  tier: MaxHealth;
  mode: AddMode;
}) {
  return (
    <div className="grid gap-3" data-testid="waiver-confirm">
      {servers.length > 0 && (
        <ul className="divide-y divide-border/60 rounded-lg border" aria-label="Servers that need a fix">
          {servers.map((server) => (
            <li key={server.id} className="grid gap-0.5 px-2.5 py-1.5 text-xs" data-testid="waiver-server" data-server={server.name}>
              <span className="break-all font-mono">{server.name}</span>
              <span className="text-status-warning-fg">{server.health_problems.join(" · ") || `health ${server.health}`}</span>
            </li>
          ))}
        </ul>
      )}
      <ul className="space-y-2" aria-label="What it means">
        <Line icon={ShieldAlert} tone="text-status-warning-fg">
          {mode === "count" ? (
            <>
              The request accepts server-scan health down to <strong>{tier}</strong> (max_health):{" "}
              {total === 1 ? "the run takes" : `each of the ${total} runs takes`} the best server it finds, {bestFirst(tier)}.
            </>
          ) : (
            <>
              The request accepts server-scan health down to <strong>{tier}</strong> (max_health) for {whom(total, servers.length)}:
              the workflow installs each one whose tier is {tier} or better.
            </>
          )}
        </Line>
        <Line icon={ShieldCheck} tone="text-muted-foreground">
          At any tier it still refuses {STILL_REFUSED}.
        </Line>
        <Line icon={TriangleAlert} tone="text-muted-foreground">
          The server may join a NodePool with a storage or power fault. The run lists the tier it accepted.
        </Line>
      </ul>
    </div>
  );
}
