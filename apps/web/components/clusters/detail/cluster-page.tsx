"use client";

import { useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ProblemList } from "@/components/common/problem-list";
import { ClusterDriftPanel } from "@/components/clusters/cluster-drift";
import { ClusterHeader } from "@/components/clusters/cluster-header";
import { FixAddonDialog } from "@/components/clusters/fix-addon-dialog";
import { SyncDialog } from "@/components/clusters/sync-dialog";
import { DeleteClusterDialog } from "@/components/clusters/delete-cluster-dialog";
import { ClusterPoliciesLine } from "@/components/policies/cluster-policies-line";
import { isApiError } from "@/lib/api-client";
import { requestedTab } from "@/lib/cluster-tabs";
import { useShownNetwork } from "@/stores/network-store";
import { EditingNotice, WriteProblem } from "./file-tab";
import { HistoryTab } from "./history-tab";
import { ModifyReview } from "./modify-review";
import { NodepoolsTab } from "./nodepools-tab";
import { OverviewTab } from "./overview-tab";
import { useClusterPage } from "./use-cluster-page";
import { useClusterWrites } from "./use-cluster-writes";

/**
 * A cluster's page: its header and actions, the Overview, Nodepools, Drift
 * and History tabs (ADR-0078: Nodepools holds what the Nodes and YAML tabs
 * held), and the dialogs its writes open (modify, delete, sync, fix an add-on).
 */
export function ClusterPage({ name }: { name: string }) {
  const page = useClusterPage(name);
  const writes = useClusterWrites(name, page);
  const { cluster, isLoading, isAdmin, mounted, mce, where, drift, driftRead, activeTab, setActiveTab } = page;
  const { isEditing, editBase, editYaml, fixingAddon, setFixingAddon, fixAllMutation, deleteMutation } = writes;
  const [syncOpen, setSyncOpen] = useState(false);
  // Another network's copy shown (ADR-0081): no history or policies of it here, the rest read-only
  const remote = useShownNetwork() !== null;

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

      {isAdmin && mounted && !remote && <ClusterPoliciesLine name={name} where={where} enabled={Boolean(cluster)} lastCommitId={cluster?.last_commit_id ?? null} />}

      <WriteProblem writes={writes} />

      {isEditing && <EditingNotice automationKeys={cluster?.values?.automation_keys ?? []} metadata={cluster?.metadata} />}

      <Tabs
        value={activeTab}
        onValueChange={(v) => {
          // Tabs stay on the file while editing, so Cancel/Submit keep their context
          if (!isEditing) setActiveTab(requestedTab(v as string));
        }}
      >
        <TabsList aria-label="Cluster">
          <TabsTrigger value="overview" disabled={isEditing}>Overview</TabsTrigger>
          <TabsTrigger value="nodepools">Nodepools</TabsTrigger>
          <TabsTrigger value="drift" disabled={isEditing}>
            Drift
            {drift?.state === "drifted" && <span className="ml-1.5 inline-flex h-2 w-2 rounded-full bg-status-warning" />}
          </TabsTrigger>
          {!remote && <TabsTrigger value="history" disabled={isEditing}>History</TabsTrigger>}
        </TabsList>

        <TabsContent value="overview" className="mt-4 space-y-4">
          <OverviewTab name={name} page={page} />
        </TabsContent>

        {/* The cluster's nodepools, its file and their edit; inactive panels unmount, so its reads start when it opens */}
        <TabsContent value="nodepools" className="mt-4">
          <NodepoolsTab name={name} page={page} writes={writes} />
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

        {!remote && (
          <TabsContent value="history" className="mt-4 space-y-6">
            <HistoryTab page={page} />
          </TabsContent>
        )}
      </Tabs>

      {/* Modify review: the edit against the file it started from, with the replacements it may take */}
      {editBase && (
        <ModifyReview
          name={name}
          where={where}
          open={writes.reviewOpen}
          onOpenChange={writes.setReviewOpen}
          base={editBase.yaml}
          edited={editYaml}
          isPending={writes.modifyMutation.isPending}
          onConfirm={(request) => writes.modifyMutation.mutate(request)}
        />
      )}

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
