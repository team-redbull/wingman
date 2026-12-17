"use client";

import { useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ReviewDialog } from "@/components/common/review-dialog";
import { ProblemList } from "@/components/common/problem-list";
import { ClusterDriftPanel } from "@/components/clusters/cluster-drift";
import { ClusterHeader } from "@/components/clusters/cluster-header";
import { FixAddonDialog } from "@/components/clusters/fix-addon-dialog";
import { SyncDialog } from "@/components/clusters/sync-dialog";
import { DeleteClusterDialog } from "@/components/clusters/delete-cluster-dialog";
import { ClusterNodes } from "@/components/clusters/cluster-nodes";
import { isApiError } from "@/lib/api-client";
import { requestedTab } from "@/lib/cluster-tabs";
import { computeFullFileDiff } from "@/lib/diff";
import { EditingNotice, FileTab, WriteProblem } from "./file-tab";
import { HistoryTab } from "./history-tab";
import { OverviewTab } from "./overview-tab";
import { useClusterPage } from "./use-cluster-page";
import { useClusterWrites } from "./use-cluster-writes";

/**
 * A cluster's page: its header and actions, the Overview, Nodes, YAML, Drift
 * and History tabs, and the dialogs its writes open (modify, delete, sync,
 * fix an add-on).
 */
export function ClusterPage({ name }: { name: string }) {
  const page = useClusterPage(name);
  const writes = useClusterWrites(name, page);
  const { cluster, isLoading, isAdmin, mounted, mce, where, drift, driftRead, nodesTab, activeTab, setActiveTab } = page;
  const { isEditing, editBase, editYaml, fixingAddon, setFixingAddon, fixAllMutation, deleteMutation } = writes;
  const [syncOpen, setSyncOpen] = useState(false);

  if (page.detail.error) {
    return (
      <div className="p-6 max-w-5xl mx-auto space-y-4">
        <ClusterHeader name={name} />
        <ProblemList
          error={page.detail.error}
          title={isApiError(page.detail.error, 404) ? "This cluster does not exist (an MR may have deleted it)" : "The cluster could not be loaded"}
        />
      </div>
    );
  }

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <ClusterHeader
        name={name}
        mce={mce}
        loading={isLoading}
        cluster={cluster}
        drift={drift}
        isAdmin={isAdmin}
        actions={{
          editing: isEditing,
          unchanged: writes.unchanged,
          onEdit: writes.handleStartEdit,
          onCancelEdit: writes.handleCancelEdit,
          onReview: () => { writes.setWriteError(null); writes.setReviewOpen(true); },
          onDelete: () => { writes.setWriteError(null); writes.setDeleteReviewOpen(true); },
          deleting: deleteMutation.isPending,
        }}
      />

      <WriteProblem writes={writes} />

      {isEditing && <EditingNotice automationKeys={cluster?.values?.automation_keys ?? []} metadata={cluster?.metadata} />}

      <Tabs
        value={activeTab}
        onValueChange={(v) => {
          // Tabs stay on the file while editing, so Cancel/Submit keep their context
          if (!isEditing) setActiveTab(requestedTab(v as string));
        }}
      >
        <TabsList>
          <TabsTrigger value="overview" disabled={isEditing}>Overview</TabsTrigger>
          {nodesTab && <TabsTrigger value="nodes" disabled={isEditing}>Nodes</TabsTrigger>}
          <TabsTrigger value="yaml">YAML</TabsTrigger>
          <TabsTrigger value="drift" disabled={isEditing}>
            Drift
            {drift?.state === "drifted" && <span className="ml-1.5 inline-flex h-2 w-2 rounded-full bg-status-warning" />}
          </TabsTrigger>
          <TabsTrigger value="history" disabled={isEditing}>History</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-4 space-y-4">
          <OverviewTab name={name} page={page} />
        </TabsContent>

        {/* The servers server-scan places in the cluster, an admin's; read when the tab opens (inactive panels unmount) */}
        {nodesTab && (
          <TabsContent value="nodes" className="mt-4">
            {mounted ? (
              <ClusterNodes name={name} where={where} isAdmin={isAdmin} enabled={activeTab === "nodes"} kv={cluster?.kind === "kv"} />
            ) : (
              <Skeleton className="h-40 w-full rounded-xl" />
            )}
          </TabsContent>
        )}

        <TabsContent value="yaml" className="mt-4">
          <FileTab name={name} page={page} writes={writes} />
        </TabsContent>

        <TabsContent value="drift" className="mt-4 space-y-4">
          <ClusterDriftPanel
            drift={drift}
            isLoading={isLoading || driftRead.isLoading}
            error={driftRead.error}
            isAdmin={isAdmin}
            onFix={setFixingAddon}
            onFixAll={() => fixAllMutation.mutate(drift?.addon_drift ?? [])}
            fixAllPending={fixAllMutation.isPending}
            onSync={() => setSyncOpen(true)}
          />
        </TabsContent>

        <TabsContent value="history" className="mt-4 space-y-6">
          <HistoryTab page={page} />
        </TabsContent>
      </Tabs>

      {/* Modify review: the edit against the file it started from */}
      <ReviewDialog
        open={writes.reviewOpen}
        onOpenChange={writes.setReviewOpen}
        title={`Review: Modify Cluster "${name}"`}
        description="Full file shown — green lines added, red lines removed. If the file changed since you started editing, the MR is refused and nothing is overwritten."
        diff={editBase ? computeFullFileDiff(editBase.yaml, editYaml) : undefined}
        onConfirm={() => writes.modifyMutation.mutate()}
        isPending={writes.modifyMutation.isPending}
        confirmLabel="Confirm — Create MR"
        size="xl"
      />

      <DeleteClusterDialog
        open={writes.deleteReviewOpen}
        onOpenChange={writes.setDeleteReviewOpen}
        name={name}
        site={page.site}
        mce={mce}
        where={where}
        cluster={cluster}
        isAdmin={isAdmin}
        isPending={deleteMutation.isPending}
        onConfirm={(confirm) => deleteMutation.mutate(confirm)}
      />

      {syncOpen && (
        <SyncDialog
          name={name}
          where={where}
          onClose={() => setSyncOpen(false)}
          onInstallAddons={(entries) => fixAllMutation.mutateAsync(entries)}
        />
      )}

      {fixingAddon && (
        <FixAddonDialog
          entry={fixingAddon}
          onClose={() => setFixingAddon(null)}
          onConfirm={() => writes.addonFixMutation.mutate(fixingAddon)}
          pending={writes.addonFixMutation.isPending}
        />
      )}
    </div>
  );
}
