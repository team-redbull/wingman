"use client";

import Link from "next/link";
import { Edit2, Layers, Lock } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ProblemList } from "@/components/common/problem-list";
import { StaleAlert } from "@/components/common/stale-alert";
import { ClusterFileEditor } from "@/components/clusters/cluster-file-editor";
import { isApiError } from "@/lib/api-client";
import { writeErrorTitle } from "@/lib/write-errors";
import type { ClusterMetadata } from "@/types";
import type { ClusterPageState } from "./use-cluster-page";
import type { ClusterWrites } from "./use-cluster-writes";

/** A 409 REVISION_CONFLICT: the file moved since this page read it. */
const STALE_FILE =
  "The cluster file changed since you opened it (CI, a platform workflow or another person may have committed to it). Reload to see the current file, then make your change again.";

/** A refused write, below the header: a stale file offers a reload, anything else is listed. */
export function WriteProblem({ writes }: { writes: ClusterWrites }) {
  const { writeError } = writes;
  if (!writeError) return null;
  return isApiError(writeError, "REVISION_CONFLICT") ? (
    <StaleAlert message={STALE_FILE} onReload={writes.reloadAfterConflict} />
  ) : (
    <ProblemList error={writeError} title={writeErrorTitle(writeError)} />
  );
}

/**
 * While the file is edited: how to submit, the flavor whose locks the edit must
 * keep (ADR-0075: day1 refuses one that breaks a lock), and the keys automation owns.
 */
export function EditingNotice({ automationKeys, metadata }: { automationKeys: string[]; metadata?: ClusterMetadata }) {
  // Without a version the header links no locks to keep: day1 checks none
  const flavor = metadata?.spec_name && metadata.spec_version ? { name: metadata.spec_name, version: metadata.spec_version } : null;
  return (
    <div className="rounded-lg border border-primary/20 bg-primary/5 px-4 py-2.5 text-xs text-primary space-y-1">
      <p className="flex items-center gap-2">
        <Edit2 className="h-3.5 w-3.5 shrink-0" />
        Editing the cluster file — use <strong>Review &amp; Submit</strong> to open a merge request.
      </p>
      {flavor && (
        <p className="flex items-center gap-2 text-muted-foreground" data-testid="editing-flavor">
          <Layers className="h-3.5 w-3.5 shrink-0" />
          <span>
            This cluster follows flavor{" "}
            <Link href={`/specs/${encodeURIComponent(flavor.name)}`} className="font-medium text-primary hover:underline">{flavor.name}</Link>{" "}
            at v{flavor.version}; its locked values can&apos;t be changed here. Change the flavor instead: a new version
            reaches this cluster through its own merge request.
          </span>
        </p>
      )}
      {automationKeys.length > 0 && (
        <p className="flex items-center gap-2 text-muted-foreground">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          Automation owns <span className="font-mono">{automationKeys.join(", ")}</span>; keep them as they are.
        </p>
      )}
    </div>
  );
}

/** The YAML tab: the cluster file, or its editor while it is edited. */
export function FileTab({ name, page, writes }: { name: string; page: ClusterPageState; writes: ClusterWrites }) {
  const { cluster, isLoading, mce, where } = page;
  const clusterName = cluster?.hosted_cluster.cluster_name ?? "";
  return (
    <Card>
      <CardContent className="p-0">
        {isLoading ? (
          <div className="p-4 space-y-2">
            {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-4 w-full" />)}
          </div>
        ) : writes.isEditing ? (
          <ClusterFileEditor
            value={writes.editYaml}
            onChange={writes.setEditYaml}
            mce={mce}
            base={writes.editBase?.yaml ?? ""}
            clusterName={clusterName}
            source={{ name, where, mce, clusterName, flavor: cluster?.metadata.spec_name ?? null }}
          />
        ) : (
          <pre className="overflow-auto p-4 text-xs font-mono bg-zinc-950 text-zinc-200 rounded-md leading-5 max-h-[600px]">
            {cluster?.yaml}
          </pre>
        )}
      </CardContent>
    </Card>
  );
}
