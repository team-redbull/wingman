"use client";

import type { ReactNode } from "react";
import { fieldInputClassName, type FieldInputContext, type FormValues } from "@/components/clusters/dynamic-variable-form";
import { composeName, formNameProblems, isSuffixPath } from "@/lib/nodepool-names";
import { cn } from "@/lib/utils";
import { moreNodeTypes, NODE_TYPE, zoneInfraEnvs } from "@/lib/zone-form";
import type { NodeType } from "@/types";

/** The form's nodepool at `index`, as a map; `undefined` when it has none. */
function poolAt(form: FormValues, index: number): Record<string, unknown> | undefined {
  const pools = form.nodepools;
  const pool = Array.isArray(pools) ? pools[index] : undefined;
  return pool && typeof pool === "object" && !Array.isArray(pool) ? (pool as Record<string, unknown>) : undefined;
}

/**
 * A flavor's named nodepool (ADR-0075): **Nodepool <name>**, the flavor's and
 * never changed here, and the NodePools it writes, `<node type>-<zone>-<name>`
 * for every row above 0.
 */
function FlavorPoolName({ testId, name, zones, problem }: { testId: string; name: string; zones: string[] | null; problem: string | undefined }) {
  return (
    <div className="min-w-0 space-y-1" data-testid={testId}>
      <p className="text-sm">
        Nodepool <span className="font-mono font-medium" data-testid={`${testId}-pool`}>{name}</span>
        <span className="ml-1.5 text-xs text-muted-foreground">· the flavor&apos;s name</span>
      </p>
      <p id={`${testId}-preview`} className="text-xs text-muted-foreground" data-testid={`${testId}-preview`}>
        {zones && zones.length > 0 ? (
          <>NodePools <span className="font-mono text-foreground break-all">{zones.map((zone) => composeName(zone, name)).join(", ")}</span>, each with this nodepool&apos;s configuration; a row at 0 writes none.</>
        ) : (
          <>Its NodePools are <span className="font-mono">&lt;node type&gt;-&lt;zone&gt;-{name}</span>, once its node type is chosen.</>
        )}
      </p>
      {problem && (
        <p role="alert" className="text-xs text-destructive" data-testid={`${testId}-problem`}>
          {problem}
        </p>
      )}
    </div>
  );
}

/**
 * The create form's NodePool name (ADR-0071): the nodepool's InfraEnv (its
 * node type and zone, ADR-0072), fixed, then the suffix a person may add, and
 * the whole name under it. The suffix lets several nodepools draw from one
 * node type in one zone; a clash, a bad suffix or a
 * name over 63 characters shows here before day1 is asked. Day1 offers the
 * input only when the specs project's template writes the name. A nodepool
 * spread over zones (ADR-0072) has a NodePool in each, one suffix for all.
 * `undefined` for any other field.
 */
export function nodepoolNameInput(
  { path, value, onChange, locked }: FieldInputContext, form: FormValues, nodeTypes?: NodeType[] | null
): ReactNode | undefined {
  if (!isSuffixPath(path)) return undefined;
  const index = Number(/\[(\d+)\]/.exec(path)?.[1] ?? 0);
  const pool = poolAt(form, index) ?? {};
  const zones = zoneInfraEnvs(pool, nodeTypes);
  // Only a node type spread over zones has a zone in its name; one in a single InfraEnv is named after it.
  const spread = zones !== null && zones.length > 1;
  const own = spread ? `${moreNodeTypes(pool).length > 0 ? "<node type>" : String(pool[NODE_TYPE])}-<zone>` : (zones?.[0] ?? pool.infra_env);
  const infraEnv = typeof own === "string" ? own : "";
  const suffix = typeof value === "string" ? value : "";
  const problem = formNameProblems(form.nodepools, (p) => zoneInfraEnvs(p, nodeTypes))[index];
  const testId = `nodepool-${index}-name`;
  if (locked && suffix) return <FlavorPoolName testId={testId} name={suffix} zones={zones} problem={problem} />;
  return (
    <div className="min-w-0 space-y-1" data-testid={testId}>
      <div className="flex min-w-0 items-center gap-1">
        <span
          className="max-w-[60%] shrink-0 truncate font-mono text-sm text-muted-foreground"
          title={infraEnv || undefined}
          aria-hidden
          data-testid={`${testId}-prefix`}
        >
          {infraEnv || "<node type>-<zone>"}-
        </span>
        <input
          aria-label={`Nodepool ${index + 1} name suffix`}
          aria-invalid={problem !== undefined}
          aria-describedby={`${testId}-preview`}
          className={cn(fieldInputClassName, "min-w-0 font-mono")}
          placeholder="none"
          autoComplete="off"
          spellCheck={false}
          readOnly={locked}
          value={suffix}
          onChange={(e) => onChange(e.target.value)}
          data-testid={`${testId}-suffix`}
        />
      </div>
      <p id={`${testId}-preview`} className="text-xs text-muted-foreground" data-testid={`${testId}-preview`}>
        NodePool{spread ? "s" : ""}{" "}
        {zones && zones.length > 0 ? (
          <span className="font-mono text-foreground break-all">{zones.map((zone) => composeName(zone, suffix)).join(", ")}</span>
        ) : infraEnv ? (
          <span className="font-mono text-foreground break-all">{composeName(infraEnv, suffix)}</span>
        ) : (
          "named after its node type and zone, once they are chosen"
        )}
        {spread || !infraEnv
          ? ": its node type and zone, then the suffix. Another nodepool of the same node type and zone needs another suffix."
          : ": its InfraEnv, then the suffix. Another nodepool on the same InfraEnv needs another suffix."}
      </p>
      {problem && (
        <p role="alert" className="text-xs text-destructive" data-testid={`${testId}-problem`}>
          {problem}
        </p>
      )}
    </div>
  );
}
