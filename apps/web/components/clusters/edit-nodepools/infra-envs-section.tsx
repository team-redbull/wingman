"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle } from "lucide-react";
import { isApiError } from "@/lib/api-client";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { fileNodepools, withInfraEnvs, type FileNodepool } from "@/lib/infra-envs";
import { AlsoDrawsFrom } from "@/components/clusters/also-draws-from";

/** The MCE's InfraEnvs, as the create form reads them; `null` when live status is off. */
function useMceInfraEnvs(mce: string) {
  return useQuery<string[] | null>({
    queryKey: day1Keys.fleet.infraEnvs(mce),
    queryFn: async () => {
      try {
        return await day1Api.fleet.infraEnvs(mce);
      } catch (error) {
        if (isApiError(error, "FEATURE_DISABLED")) return null;
        throw error;
      }
    },
    enabled: Boolean(mce),
    staleTime: 60_000,
    retry: false,
  });
}

function PoolRow({ pool, text, onChange, options, loading, onRefused }: {
  pool: FileNodepool;
  text: string;
  onChange: (text: string) => void;
  options: string[] | undefined;
  loading: boolean;
  onRefused: (index: number) => void;
}) {
  const set = (names: string[]) => {
    const edited = withInfraEnvs(text, pool.index, names);
    if (edited === null) onRefused(pool.index);
    else onChange(edited);
  };
  return (
    <li className="grid gap-x-4 gap-y-1.5 px-3 py-2 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]" data-testid={`edit-nodepool-${pool.index}`}>
      <div className="min-w-0 text-xs">
        <p className="font-mono font-medium text-foreground break-all">{pool.first}</p>
        <p className="text-[11px] text-muted-foreground">{pool.name ? `NodePool ${pool.name}` : "its own node type and zone: names the NodePool"}</p>
      </div>
      <AlsoDrawsFrom
        value={pool.additional}
        onChange={set}
        own={pool.first}
        options={options}
        loading={loading}
        readOnly={pool.replace}
        label={`${pool.first} also draws from`}
        note={pool.replace ? "upgradeType Replace: a change of where it draws from would replace every node, so it stays as it is." : undefined}
        testId={`edit-nodepool-${pool.index}-infra-envs`}
      />
    </li>
  );
}

/**
 * Each NodePool's InfraEnvs, with `DAY1_MULTI_INFRAENV_NODEPOOLS` on (day1's
 * template schema offers the input; ADR-0064): its own InfraEnv, which names
 * the NodePool and is never changed here, and those it also draws from,
 * picked from the MCE's list. A card of its own under the logical nodepools,
 * since it is per NodePool, not per logical nodepool. A layout it cannot edit
 * is left to the YAML view.
 */
export function InfraEnvsSection({ text, onChange, mce }: { text: string; onChange: (text: string) => void; mce: string }) {
  const pools = useMemo(() => fileNodepools(text), [text]);
  const { data: infraEnvs, isLoading } = useMceInfraEnvs(mce);
  const [refused, setRefused] = useState<number | null>(null);
  if (!pools || pools.length === 0) return null;
  return (
    <section className="overflow-hidden rounded-lg border bg-card text-card-foreground" aria-label="Node types per NodePool" data-testid="edit-infra-envs">
      <h4 className="px-3 pt-2.5 pb-1 text-sm font-medium">Also draws from</h4>
      <ul className="divide-y divide-border/60">
        {pools.map((pool) => (
          <PoolRow key={pool.index} pool={pool} text={text} onChange={(t) => { setRefused(null); onChange(t); }} options={infraEnvs ?? undefined} loading={isLoading} onRefused={setRefused} />
        ))}
      </ul>
      {refused !== null && (
        <p role="alert" className="flex items-start gap-1.5 px-3 pb-2.5 text-xs text-status-warning-fg" data-testid="edit-infra-envs-refused">
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />
          This NodePool&apos;s lines are not in a layout this can edit: change its additionalInfraEnvNames in YAML.
        </p>
      )}
    </section>
  );
}
