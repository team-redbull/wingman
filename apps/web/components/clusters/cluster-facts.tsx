"use client";

import Link from "next/link";
import { Clock3, ExternalLink, TriangleAlert } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ClusterSegmentsLink } from "@/components/clusters/segments-link";
import { Skeleton } from "@/components/ui/skeleton";
import { useClusterNetwork } from "@/lib/network";
import { useIsAdmin } from "@/stores/auth-store";
import { formatDate } from "@/lib/utils";
import type { ClusterDetail, ClusterNetworkRead, ClusterValues } from "@/types";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <span className="text-muted-foreground shrink-0">{label}</span>
      <span className="font-medium text-right min-w-0 break-words">{children}</span>
    </div>
  );
}

/** Shown in place of a value automation has not written yet. */
function Pending({ what }: { what: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-status-provisioning/10 px-2 py-0.5 text-xs font-medium text-status-provisioning-fg" title={what}>
      <Clock3 className="h-3 w-3" />pending
    </span>
  );
}

function ownerText(owner: ClusterValues["owner"]): string | null {
  if (!owner) return null;
  const parts = ["merkaz", "anaf", "mador"].map((k) => owner[k]).filter((v) => v !== undefined && v !== null && v !== "");
  return parts.length > 0 ? parts.join(" / ") : null;
}

/** `mastertagAction` sits beside the mastertag: the Upgrade, when upgrades are on (ADR-0055). */
export function ClusterInfoCard({ cluster, mastertagAction }: { cluster: ClusterDetail; mastertagAction?: React.ReactNode }) {
  const values = cluster.values;
  const mastertag = values?.mastertag ?? null;
  const owner = ownerText(values?.owner ?? null);
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm text-muted-foreground">Cluster</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <Row label="Site">{cluster.site}</Row>
        {/* A KV cluster's folder is a seed (ADR-0067); a viewer's cluster has no MCE (ADR-0068) */}
        {cluster.mce && <Row label={cluster.kind === "kv" ? "Seed" : "MCE"}>{cluster.mce}</Row>}
        <Row label="Mastertag">
          {mastertag ? (
            <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
              <span className="font-mono text-xs">{mastertag}</span>
              {cluster.mce_default_mastertag && cluster.mce_default_mastertag !== mastertag && (
                <span className="text-xs text-muted-foreground font-normal">MCE default {cluster.mce_default_mastertag}</span>
              )}
              {mastertagAction}
            </span>
          ) : "—"}
        </Row>
        {values && <Row label="Platform">{values.platform}</Row>}
        <Row label="Owner">{owner ?? <span className="text-muted-foreground font-normal">—</span>}</Row>
        <Row label="Last change">
          {cluster.metadata.created_by || "—"}
          {cluster.metadata.created_at && (
            <span className="text-muted-foreground font-normal"> · {formatDate(cluster.metadata.created_at)}</span>
          )}
        </Row>
        {cluster.path && <div className="pt-1 border-t border-border/50">
          <p className="text-xs text-muted-foreground mb-0.5">File</p>
          {cluster.gitlab_url ? (
            <a
              href={cluster.gitlab_url}
              target="_blank"
              rel="noopener noreferrer"
              className="group inline-flex items-start gap-1 font-mono text-xs break-all hover:text-primary transition-colors"
            >
              {cluster.path}
              <ExternalLink className="h-3 w-3 shrink-0 mt-0.5 opacity-60 group-hover:opacity-100" />
            </a>
          ) : (
            <p className="font-mono text-xs break-all">{cluster.path}</p>
          )}
        </div>}
      </CardContent>
    </Card>
  );
}

/**
 * The EPG: the one network fact the file does not carry, from
 * segments-manager's record of the file's segment. Never blocks the card.
 */
function EpgValue({ read, isPending, error }: { read: ClusterNetworkRead | undefined; isPending: boolean; error: unknown }) {
  if (isPending) return <Skeleton className="h-3.5 w-28" />;
  if (error || read?.ledger_error) {
    return (
      <span
        data-testid="network-epg-unknown"
        className="text-xs font-normal text-muted-foreground"
        title={read?.ledger_error ?? "The network could not be read"}
      >
        unknown
      </span>
    );
  }
  if (!read?.epg) return <span className="text-muted-foreground">—</span>;
  return <span data-testid="network-epg" className="font-mono text-xs">{read.epg}</span>;
}

/**
 * The HostedCluster the chart renders and the file's network. The EPG, what
 * segments-manager says that disagrees and its link are an admin's: a
 * viewer's network is the file's VLAN and segment (ADR-0068).
 */
export function HostedClusterCard({ cluster, where }: { cluster: ClusterDetail; where: string }) {
  const isAdmin = useIsAdmin();
  const network = cluster.values?.network;
  const vlan = network?.vlan_id;
  const net = useClusterNetwork(cluster.name, where, isAdmin);
  const problems = net.data?.problems ?? [];
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm text-muted-foreground">HostedCluster &amp; network</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <Row label="Name"><span className="font-mono text-xs">{cluster.hosted_cluster.name}</span></Row>
        <Row label="Namespace"><span className="font-mono text-xs">{cluster.hosted_cluster.namespace}</span></Row>
        <Row label="clusterName"><span className="font-mono text-xs">{cluster.hosted_cluster.cluster_name}</span></Row>
        {cluster.values && (
          <>
            <Row label="VLAN">
              {vlan !== null && vlan !== undefined && vlan !== ""
                ? <span data-testid="network-vlan" className="font-mono text-xs">{String(vlan)}</span>
                : <Pending what="The provision-cluster workflow writes vlanId when it pushes the new file" />}
            </Row>
            <Row label="Segment">
              {network?.segment
                ? <span data-testid="network-segment" className="font-mono text-xs">{network.segment}</span>
                : network?.dhcp_network
                  ? <span className="font-mono text-xs" title="Not a /24 network address">{network.dhcp_network}</span>
                  : <Pending what="The provision-cluster workflow writes dhcp_values when it pushes the new file" />}
            </Row>
            {isAdmin && (
              <Row label="EPG">
                <EpgValue read={net.data} isPending={net.isPending} error={net.error} />
              </Row>
            )}
            {problems.length > 0 && (
              <ul data-testid="network-problems" className="space-y-1 rounded-md bg-status-warning/10 px-2.5 py-1.5 text-xs text-status-warning-fg">
                {problems.map((p) => (
                  <li key={p} className="flex items-start gap-1.5">
                    <TriangleAlert className="mt-px h-3 w-3 shrink-0" aria-hidden />
                    <span>{p}</span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        <ClusterSegmentsLink name={cluster.name} external={cluster.segments_manager} />
      </CardContent>
    </Card>
  );
}

export function SpecCard({ cluster }: { cluster: ClusterDetail }) {
  const { spec_name, spec_version, requested_addons } = cluster.metadata;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm text-muted-foreground">Flavor</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {spec_name ? (
          <>
            <Row label="Name">
              <Link href={`/specs/${encodeURIComponent(spec_name)}`} className="hover:underline">{spec_name}</Link>
            </Row>
            {spec_version && <Row label="Version"><Badge variant="outline">v{spec_version}</Badge></Row>}
            {requested_addons.length > 0 && (
              <div className="pt-1 border-t border-border/50">
                <p className="text-xs text-muted-foreground mb-1">Requested addons</p>
                <div className="flex flex-wrap gap-1.5">
                  {requested_addons.map((a) => {
                    const overrides = Object.keys(a.override_values).length;
                    return (
                      <span key={`${a.team}/${a.name}`} className="rounded-lg border px-2 py-1 text-xs">
                        <span className="font-medium">{a.name}</span>
                        <span className="text-muted-foreground"> · {a.team} · {a.version}</span>
                        {overrides > 0 && <span className="text-primary"> · {overrides} override{overrides !== 1 ? "s" : ""}</span>}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        ) : (
          <p className="text-muted-foreground italic">Follows no flavor</p>
        )}
      </CardContent>
    </Card>
  );
}
