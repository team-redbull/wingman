"use client";

import Link from "next/link";
import { Boxes, Server, ServerCog, Sprout } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { ClustersBySiteCard } from "@/components/overview/clusters-by-site-card";
import { FreeServersCard } from "@/components/overview/free-servers-card";
import { StatCard } from "@/components/overview/stat-cards";
import { isApiError } from "@/lib/api-client";
import { useInventory } from "@/lib/api/inventory";
import { infrastructureCounts } from "@/lib/infrastructure";
import { serverCapacity } from "@/lib/overview/capacity";
import { cn, plural } from "@/lib/utils";
import { useShownNetwork } from "@/stores/network-store";
import { AttentionCard } from "./attention-card";
import { PageHeader } from "./page-parts";
import { useAllClusters, useMces } from "./use-infrastructure";

const SECONDARY = buttonVariants({ variant: "outline", size: "sm" });

const failed = (error: unknown) => (error ? "Could not be loaded" : undefined);

function FreeServersStat() {
  const inventory = useInventory();
  const off = isApiError(inventory.error, "FEATURE_DISABLED");
  const free = inventory.data ? serverCapacity(inventory.data.mces).free : undefined;
  return (
    <StatCard
      title="Free Servers" value={off ? undefined : free}
      hint={off ? "Not set up here" : failed(inventory.error) ?? "In the MCEs' inventories"}
      icon={Boxes} href="/inventory" loading={inventory.isLoading} color={free === 0 ? "orange" : "blue"}
    />
  );
}

/** The numbers: Customer MCEs and their sites, seeds and their zones, KV clusters, and this network's free servers. */
function InfrastructureStats({ remote }: { remote: boolean }) {
  const mces = useMces();
  const clusters = useAllClusters();
  const counts = infrastructureCounts(mces.data ?? [], clusters.data ?? []);
  return (
    <div className={cn("grid grid-cols-2 gap-4", remote ? "lg:grid-cols-3" : "lg:grid-cols-4")}>
      <StatCard
        title="Customer MCEs" value={mces.data ? counts.mces : undefined}
        hint={failed(mces.error) ?? plural(counts.sites, "site")}
        icon={ServerCog} href="/mces" loading={mces.isLoading}
      />
      <StatCard
        title="Seeds" value={mces.data ? counts.seeds : undefined}
        hint={failed(mces.error) ?? plural(counts.zones, "zone")}
        icon={Sprout} href="/seeds" loading={mces.isLoading} color="green"
      />
      <StatCard
        title="KV Clusters" value={clusters.data ? counts.kvClusters : undefined}
        hint={failed(clusters.error) ?? "Hosting the tenants' VMs"}
        icon={Server} href="/seeds" loading={clusters.isLoading}
      />
      {!remote && <FreeServersStat />}
    </div>
  );
}

/**
 * The Infrastructure workspace's home (ADR-0067): what serves the customers'
 * clusters at a glance. The MCEs and seeds from the day1 repo, the KV
 * clusters, and Inventory Management's free servers; then what wants an
 * admin (Attention: unused configs, what is over a limit, replacements done
 * or overdue, ADR-0077); then where the tenants' clusters run and each MCE's
 * free servers, the two cards that name MCEs and so left the Customers Overview.
 * Another network's copy has no inventory: what reads it is left out (ADR-0081).
 */
export function InfrastructureOverview() {
  const remote = useShownNetwork() !== null;
  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-8 animate-in fade-in duration-300">
      <PageHeader title="Infrastructure" subtitle="The MCEs, seeds and servers behind the customers' clusters">
        {!remote && (
          <div className="flex flex-wrap items-center gap-2" data-testid="infrastructure-actions">
            <Link href="/inventory" className={SECONDARY}><Boxes aria-hidden />Inventory Management</Link>
          </div>
        )}
      </PageHeader>

      <InfrastructureStats remote={remote} />

      <AttentionCard />

      <div className={cn("grid gap-4", !remote && "lg:grid-cols-2")} data-testid="infrastructure-sections">
        <ClustersBySiteCard />
        {!remote && <FreeServersCard />}
      </div>
    </div>
  );
}
