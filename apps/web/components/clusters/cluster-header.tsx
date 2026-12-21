"use client";

import Link from "next/link";
import { ArrowLeft, Edit2, ExternalLink, Eye, Package, Sprout, Trash2, X } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { FlavorStateBadge } from "@/components/clusters/drift-badge";
import { FrozenHint } from "@/components/freezes/frozen-hint";
import { useFrozen } from "@/components/freezes/use-freezes";
import { updateOf } from "@/components/clusters/cluster-drift";
import { chartsHref } from "@/lib/day2";
import { isKvCluster } from "@/lib/workspaces";
import { useShownNetwork } from "@/stores/network-store";
import type { ClusterDetail, ClusterDrift } from "@/types";

/** What an admin does from the header: edit the file (then cancel or review it), or delete the cluster. */
export interface ClusterHeaderActions {
  editing: boolean;
  /** Editing, and the YAML is the file it started from. */
  unchanged: boolean;
  onEdit: () => void;
  onCancelEdit: () => void;
  onReview: () => void;
  onDelete: () => void;
  deleting: boolean;
}

/**
 * An admin's buttons: Edit and Delete, or while editing, Cancel and Review &
 * Submit. A change freeze over the cluster's MCE or site disables the writes,
 * with the freeze in their hint (ADR-0079).
 */
function AdminButtons({ actions, cluster }: { actions: ClusterHeaderActions; cluster: ClusterDetail }) {
  const { editing, unchanged } = actions;
  const frozen = useFrozen({ site: cluster.site, mce: cluster.mce });
  if (editing) {
    return (
      <>
        <button onClick={actions.onCancelEdit} className={buttonVariants({ variant: "outline", size: "sm" })}>
          <X className="h-4 w-4 mr-1.5" />Cancel
        </button>
        <FrozenHint freeze={frozen}>
          <button
            onClick={actions.onReview}
            disabled={unchanged || frozen !== null}
            title={unchanged ? "No changes to submit" : undefined}
            className={buttonVariants({ size: "sm" })}
          >
            <Eye className="h-4 w-4 mr-1.5" />
            {unchanged ? "No Changes" : "Review & Submit"}
          </button>
        </FrozenHint>
      </>
    );
  }
  return (
    <>
      <FrozenHint freeze={frozen} testId="cluster-edit-frozen">
        <button className={buttonVariants({ variant: "outline", size: "sm" })} onClick={actions.onEdit} disabled={frozen !== null} data-testid="cluster-edit">
          <Edit2 className="h-4 w-4 mr-1.5" />Edit
        </button>
      </FrozenHint>
      <FrozenHint freeze={frozen} testId="cluster-delete-frozen">
        <button className={buttonVariants({ variant: "destructive", size: "sm" })} onClick={actions.onDelete} disabled={actions.deleting || frozen !== null}>
          <Trash2 className="h-4 w-4 mr-1.5" />Delete
        </button>
      </FrozenHint>
    </>
  );
}

/**
 * The cluster page's header: back to Clusters, the name and its flavor's
 * state, and once the file is read, its links and an admin's buttons. While
 * `loading`, a placeholder where the name goes (the server's render, too).
 */
export function ClusterHeader({ name, mce, loading = false, cluster, drift, isAdmin = false, actions }: {
  name: string;
  mce?: string;
  loading?: boolean;
  cluster?: ClusterDetail;
  drift?: ClusterDrift;
  isAdmin?: boolean;
  actions?: ClusterHeaderActions;
}) {
  // A KV cluster's page is the Infrastructure workspace's (ADR-0067): back to the seeds, which
  // another network's copy does not have (ADR-0081)
  const remote = useShownNetwork() !== null;
  const kv = cluster ? isKvCluster(cluster) : false;
  const toSeeds = kv && !remote;
  return (
    <div className="flex items-start gap-3 flex-wrap">
      <Link
        href={toSeeds ? "/seeds" : "/clusters"}
        aria-label={toSeeds ? "Back to Seeds & KV Clusters" : "Back to Clusters"}
        className={buttonVariants({ variant: "ghost", size: "icon" })}
      >
        <ArrowLeft className="h-4 w-4" />
      </Link>
      <div className="flex-1 min-w-0">
        {loading ? (
          <Skeleton className="h-7 w-48" />
        ) : (
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-2xl font-bold tracking-tight break-all">{name}</h1>
            {kv && (
              <span
                data-testid="kv-cluster-badge"
                title="A KV cluster on a seed: its workers host the tenants' VMs"
                className="inline-flex items-center gap-1 rounded-full bg-status-ready/12 px-2 py-0.5 text-xs font-medium text-status-ready-fg"
              >
                <Sprout aria-hidden className="h-3 w-3" />KV cluster{cluster?.naming.zone ? ` · ${cluster.naming.zone}` : ""}
              </span>
            )}
            {drift && drift.state !== "not_linked" && <FlavorStateBadge row={{ ...drift, update: updateOf(drift) }} />}
          </div>
        )}
      </div>
      {!loading && cluster && (
        <div className="flex items-center gap-2 flex-wrap">
          {cluster.gitlab_url && (
            <a
              href={cluster.gitlab_url}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ variant: "outline", size: "sm" })}
              title="View in GitLab"
            >
              <ExternalLink className="h-4 w-4 mr-1.5" />GitLab
            </a>
          )}
          <Link href={chartsHref(name, mce ?? cluster.mce ?? undefined)} className={buttonVariants({ variant: "outline", size: "sm" })}>
            <Package className="h-4 w-4 mr-1.5" />Addons
          </Link>
          {isAdmin && actions && <AdminButtons actions={actions} cluster={cluster} />}
        </div>
      )}
    </div>
  );
}
