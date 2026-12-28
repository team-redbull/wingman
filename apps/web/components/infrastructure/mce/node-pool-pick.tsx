"use client";

import { useId, type ReactNode } from "react";
import { Combobox } from "@/components/ui/combobox";
import { readyIn, type ServerPool } from "@/lib/add-node";
import { MAX_SERVERS } from "@/lib/inventory/start";
import { cn } from "@/lib/utils";

const ANY_ZONE = "any";

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-1 gap-1">
      <label htmlFor={id} className="flex min-h-6 items-center text-xs font-medium text-muted-foreground">{label}</label>
      {children}
    </div>
  );
}

/** What server-scan has for the pick, and that a zone's pick never takes a server with no zone. */
function Ready({ pool, zone, count }: { pool: ServerPool; zone: string | null; count: number }) {
  const ready = readyIn(pool, zone);
  return (
    <p className="text-xs text-muted-foreground" data-testid="node-pool-ready">
      <span className={cn(count > ready && "text-status-error-fg")}>{count > ready ? `Only ${ready} ready` : `${ready} ready`} in server-scan</span>
      {zone !== null && pool.noZone > 0 && ` · ${pool.noZone} with no zone, never drawn`}
    </p>
  );
}

/**
 * Let the workflow pick: the server type, the zone (or any) and how many, as
 * Install servers picks from an InfraEnv. An MCE's own nodes have no
 * InfraEnv, so the type and the zone are chosen apart.
 */
export function NodePoolPick({ pools, pool, zone, count, onType, onZone, onCount, disabled }: {
  pools: ServerPool[];
  pool: ServerPool | null;
  zone: string | null;
  count: number;
  onType: (type: string | null) => void;
  onZone: (zone: string | null) => void;
  onCount: (count: number) => void;
  disabled: boolean;
}) {
  const id = useId();
  if (pools.length === 0) {
    return (
      <p className="rounded-lg border border-dashed px-3 py-4 text-xs text-muted-foreground" data-testid="node-pool-none">
        No free server of a known type at its site.
      </p>
    );
  }
  const zones = [
    { value: ANY_ZONE, label: "Any zone", description: pool ? `${pool.ready} ready` : undefined },
    ...(pool?.zones ?? []).map((z) => ({ value: z.zone, label: z.zone, description: `${z.ready} ready` })),
  ];
  return (
    <div className="grid gap-2">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_6rem]">
        <Field id={`${id}-type`} label="Server type">
          <Combobox
            id={`${id}-type`} options={pools.map((p) => ({ value: p.type, label: p.type, description: `${p.ready} ready` }))}
            value={pool?.type ?? null} onValueChange={onType} placeholder="Choose a type" searchPlaceholder="Search types…"
            emptyMessage="No type matches." disabled={disabled} aria-label="Server type" data-testid="node-type"
          />
        </Field>
        <Field id={`${id}-zone`} label="Zone">
          <Combobox
            id={`${id}-zone`} options={zones} value={zone ?? ANY_ZONE} onValueChange={(next) => onZone(next === ANY_ZONE ? null : next)}
            searchPlaceholder="Search zones…" emptyMessage="No zone matches." disabled={disabled || pool === null}
            aria-label="Zone" data-testid="node-zone"
          />
        </Field>
        <Field id={`${id}-count`} label="Servers">
          <input
            id={`${id}-count`} type="number" min={1} max={MAX_SERVERS} value={Number.isNaN(count) ? "" : count}
            onChange={(e) => onCount(e.target.valueAsNumber)} aria-label="How many servers" disabled={disabled}
            aria-invalid={pool !== null && count > readyIn(pool, zone)}
            className="h-8 w-full rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-status-error dark:bg-input/30"
          />
        </Field>
      </div>
      {pool && <Ready pool={pool} zone={zone} count={count} />}
    </div>
  );
}
