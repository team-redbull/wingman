"use client";

import Link from "next/link";
import { Edit2, Lock } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Hint } from "@/components/common/hint";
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
 * While the file is edited, one line: the flavor whose locks the edit must
 * keep (ADR-0075: day1 refuses one that breaks a lock; a new version reaches
 * the cluster through its own merge request), else that Review & Submit opens
 * one; the keys automation owns in a tooltip.
 */
export function EditingNotice({ automationKeys, metadata }: { automationKeys: string[]; metadata?: ClusterMetadata }) {
  // Without a version the header links no locks to keep: day1 checks none
  const flavor = metadata?.spec_name && metadata.spec_version ? { name: metadata.spec_name, version: metadata.spec_version } : null;
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-1.5 text-xs text-muted-foreground">
      <Edit2 className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
      {flavor ? (
        <p className="min-w-0" data-testid="editing-flavor">
          Follows{" "}
          <Link href={`/specs/${encodeURIComponent(flavor.name)}`} className="font-medium text-primary hover:underline">{flavor.name}</Link>{" "}
          v{flavor.version} · its locked values can&apos;t change here
        </p>
      ) : (
        <p className="min-w-0">Editing · <strong className="font-medium text-foreground">Review &amp; Submit</strong> opens a merge request</p>
      )}
      {automationKeys.length > 0 && (
        <Hint
          label="Keys automation owns"
          hint={<>Automation owns <span className="font-mono">{automationKeys.join(", ")}</span>: keep them as they are.</>}
          className="ml-auto text-muted-foreground"
          testId="editing-automation-keys"
        >
          <Lock className="h-3.5 w-3.5" aria-hidden />
        </Hint>
      )}
    </div>
  );
}

/** The YAML tab: the cluster file, or its editor while it is edited. */
export function FileTab({ name, page, writes }: { name: string; page: ClusterPageState; writes: ClusterWrites }) {
  const { cluster, isLoading, mce, where } = page;
  const clusterName = cluster?.hosted_cluster.cluster_name ?? "";
  return (
    <Card className={writes.isEditing ? "py-0" : undefined}>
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
