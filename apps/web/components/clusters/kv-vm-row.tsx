"use client";

import Link from "next/link";
import { HealthBadge, NodeFlags, ServerStateText } from "@/components/clusters/node-badges";
import { NodeServerName } from "@/components/clusters/node-server-link";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { clusterHref } from "@/lib/clusters";
import { kvVmSizeWords, type KvVmClusterGroup } from "@/lib/kv-vms";
import type { KvVm } from "@/types";

/**
 * The rows of the KV cluster's "VMs it runs" (ADR-0074): one VM a line, its
 * name opening it in server-scan, its size and KV node beneath in muted
 * text, its health on the right. Quiet while all is well; a flag (maintenance,
 * stale, unreachable, contested) or a health that is not Healthy stands out.
 */

/** "a · b · c", with no part that is empty. */
function Meta({ parts }: { parts: (string | null)[] }) {
  const shown = parts.filter((part): part is string => Boolean(part));
  if (shown.length === 0) return null;
  return <p className="mt-0.5 text-xs text-muted-foreground break-words">{shown.join(" · ")}</p>;
}

/** One VM. `stateWords`: say server-scan's state on the right (available VMs and VMs not installed). */
export function KvVmRow({ vm, stateWords = false }: { vm: KvVm; stateWords?: boolean }) {
  return (
    <li data-testid={`kv-vm-${vm.name}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 px-4 py-2.5">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <NodeServerName server={vm} />
          <NodeFlags server={vm} />
        </div>
        <Meta
          parts={[
            vm.size ? kvVmSizeWords(vm.size) : null,
            vm.node ? `on ${vm.node}` : null,
            vm.contested_with ? `also claimed by ${vm.contested_with}` : null,
          ]}
        />
      </div>
      <div className="flex items-center gap-4">
        {stateWords && <ServerStateText state={vm.state} />}
        <HealthBadge health={vm.health} />
      </div>
    </li>
  );
}

/**
 * A tenant cluster's name: its Wingman page, under its file's name, when day1
 * knows it (server-scan may name it by its bare `clusterName`); else
 * server-scan's name, said so.
 */
export function TenantClusterName({ group }: { group: KvVmClusterGroup }) {
  const name = group.name ?? "Cluster unknown";
  if (group.ref) {
    return (
      <Link
        href={clusterHref(group.ref)}
        title={group.name && group.name !== group.ref.name ? `server-scan names it ${group.name}` : undefined}
        className="rounded-sm font-mono text-[13px] font-medium text-foreground underline-offset-4 outline-none hover:text-primary hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {group.ref.name}
      </Link>
    );
  }
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          render={<span />}
          tabIndex={0}
          data-testid="kv-vms-cluster-unknown"
          className="cursor-default rounded-sm font-mono text-[13px] font-medium text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {name}
        </TooltipTrigger>
        <TooltipContent className="max-w-xs">
          {group.name
            ? "Not in Wingman's day1 repo: server-scan names this cluster, but no cluster file renders it."
            : "server-scan names no cluster for these VMs."}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
