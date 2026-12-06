"use client";

import { Import } from "lucide-react";
import { isApiError } from "@/lib/api-client";
import { useIsAdmin } from "@/stores/auth-store";
import { buttonVariants } from "@/components/ui/button";
import { cn, plural } from "@/lib/utils";
import { ProblemList } from "@/components/common/problem-list";
import { StaleAlert } from "@/components/common/stale-alert";
import { WarningPanel } from "@/components/specs/flavor-inputs";
import { ImportClustersSheet } from "@/components/specs/import-clusters/import-sheet";
import { ClustersTab } from "./clusters-tab";
import { DeleteFlavorDialog } from "./delete-dialog";
import { DriftTab } from "./drift-tab";
import { FlavorHeader } from "./header";
import { HistoryTab } from "./history-tab";
import { OverviewTab } from "./overview-tab";
import { useFlavorDetail } from "./use-flavor-detail";

/** A 409 REVISION_CONFLICT: the flavor's file moved since this page read it. */
const STALE_SPEC =
  "The flavor changed since you opened it, so the delete was refused and nothing was changed. Reload to see the current flavor, then delete it again if you still want to.";

/** A flavor's page: its overview, the clusters that follow it, their drift, its history, and its delete. */
export function FlavorDetail({ specName }: { specName: string }) {
  const isAdmin = useIsAdmin();
  const {
    activeTab, setActiveTab, deleteReviewOpen, setDeleteReviewOpen, importOpen, setImportOpen, selectedSha, setSelectedSha,
    spec, isLoading, specError, doesNotLoad,
    clusters, clustersLoading, clustersError,
    driftResults, driftLoading, driftError,
    rollout,
    history, historyLoading, historyError,
    specAtSha, specAtShaLoading, specAtShaError,
    deleteMutation, deleteConflict, reloadAfterConflict,
  } = useFlavorDetail(specName);

  const followers = clusters?.length ?? 0;
  const follow = plural(followers, "cluster follows", "clusters follow");
  // A flavor in use is not deleted: its clusters would follow a flavor that is gone. When the
  // check fails, the review says it could not be made.
  const deleteBlocked = clustersLoading
    ? "Checking which clusters follow this flavor…"
    : followers > 0
      ? `${follow} this flavor, so it can't be deleted. ` +
        "Move them to another flavor (Add existing clusters on that flavor's page) or delete them first."
      : null;

  const canImport = isAdmin && !!spec;
  const importAction = canImport && (
    <button type="button" onClick={() => setImportOpen(true)} className={buttonVariants({ variant: "outline", size: "sm" })}>
      <Import className="h-3.5 w-3.5 mr-1.5" />Add existing clusters
    </button>
  );

  const tabs = [
    { id: "overview" as const, label: "Overview" },
    { id: "clusters" as const, label: `Clusters${clusters ? ` (${clusters.length})` : ""}` },
    { id: "drift" as const, label: "Drift" },
    { id: "history" as const, label: "History" },
  ];

  return (
    <div className="p-6 lg:p-8 max-w-5xl mx-auto space-y-6">
      <FlavorHeader
        specName={specName}
        spec={spec}
        showActions={!isLoading && isAdmin && (!!spec || doesNotLoad)}
        importAction={importAction}
        deleteBlocked={deleteBlocked}
        deletePending={deleteMutation.isPending}
        onDelete={() => { deleteMutation.reset(); setDeleteReviewOpen(true); }}
      />

      {deleteConflict && <StaleAlert message={STALE_SPEC} onReload={reloadAfterConflict} />}

      {specError && (
        <ProblemList
          error={specError}
          title={
            doesNotLoad
              ? "This flavor's file does not load. Fix it in GitLab, or delete the flavor."
              : isApiError(specError, "NOT_FOUND")
                ? "No flavor by this name."
                : undefined
          }
        />
      )}

      {spec && (
        <WarningPanel
          title={`This flavor breaks ${plural(spec.warnings?.length ?? 0, "rule")}`}
          description="It still loads and its clusters still follow it, but saving it unchanged is refused, and a lock that breaks a rule is not enforced. Edit the flavor to fix it."
          lines={spec.warnings ?? []}
          data-testid="flavor-warnings"
        />
      )}

      {/* Line tabs */}
      <div className="border-b border-border">
        <div className="flex gap-0">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                "px-4 py-2.5 text-sm font-medium border-b-2 transition-all",
                activeTab === tab.id
                  ? "border-primary text-primary"
                  : "border-transparent text-muted-foreground hover:text-foreground hover:border-border"
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {activeTab === "overview" && (isLoading || spec) && (
        <OverviewTab
          spec={spec}
          isLoading={isLoading}
          clustersLoading={clustersLoading}
          clustersError={clustersError}
          followers={followers}
          follow={follow}
          rollout={rollout}
          onShowClusters={() => setActiveTab("clusters")}
        />
      )}

      {activeTab === "clusters" && (
        <ClustersTab
          specName={specName}
          clusters={clusters}
          clustersLoading={clustersLoading}
          clustersError={clustersError}
          isAdmin={isAdmin}
          importAction={importAction}
        />
      )}

      {activeTab === "drift" && (
        <DriftTab
          driftResults={driftResults}
          driftLoading={driftLoading}
          driftError={driftError}
          isAdmin={isAdmin}
          importAction={importAction}
        />
      )}

      {activeTab === "history" && (
        <HistoryTab
          history={history}
          historyLoading={historyLoading}
          historyError={historyError}
          selectedSha={selectedSha}
          onSelect={setSelectedSha}
          specAtSha={specAtSha}
          specAtShaLoading={specAtShaLoading}
          specAtShaError={specAtShaError}
        />
      )}

      {canImport && <ImportClustersSheet flavor={specName} open={importOpen} onOpenChange={setImportOpen} />}

      <DeleteFlavorDialog
        open={deleteReviewOpen}
        onOpenChange={setDeleteReviewOpen}
        specName={specName}
        spec={spec}
        clusters={clusters}
        clustersError={clustersError}
        followers={followers}
        follow={follow}
        onConfirm={() => deleteMutation.mutate()}
        isPending={deleteMutation.isPending}
        error={deleteMutation.error}
      />
    </div>
  );
}
