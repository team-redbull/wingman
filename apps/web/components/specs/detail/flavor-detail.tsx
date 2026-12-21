"use client";

import { useIsAdmin } from "@/stores/auth-store";
import { useShownNetwork } from "@/stores/network-store";
import { readOnlyBlock } from "@/lib/freezes";
import { cn, plural } from "@/lib/utils";
import { ProblemList } from "@/components/common/problem-list";
import { StaleAlert } from "@/components/common/stale-alert";
import { WarningPanel } from "@/components/specs/flavor-inputs";
import { ImportClustersSheet } from "@/components/specs/import-clusters/import-sheet";
import { FollowActions } from "./actions";
import { ClustersTab } from "./clusters-tab";
import { DeleteFlavorDialog } from "./delete-dialog";
import { DriftTab } from "./drift-tab";
import { FlavorHeader } from "./header";
import { HistoryTab } from "./history-tab";
import { deleteBlockedReason, doesNotLoad, flavorTabs, STALE_SPEC, specProblemTitle, type FlavorTab } from "./model";
import { OverviewTab } from "./overview-tab";
import { useFlavorDetail } from "./use-flavor-detail";

function TabBar({ tabs, active, onChange }: {
  tabs: { id: FlavorTab; label: string }[];
  active: FlavorTab;
  onChange: (tab: FlavorTab) => void;
}) {
  return (
    <div className="border-b border-border">
      <div className="flex gap-0">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => onChange(tab.id)}
            className={cn(
              "px-4 py-2.5 text-sm font-medium border-b-2 transition-all",
              active === tab.id
                ? "border-primary text-primary"
                : "border-transparent text-muted-foreground hover:text-foreground hover:border-border"
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A flavor's page: its overview, the clusters that follow it, their drift, its history, and its delete. */
export function FlavorDetail({ specName }: { specName: string }) {
  const isAdmin = useIsAdmin();
  const page = useFlavorDetail(specName);
  const { tab, setTab, spec, clusters, remove } = page;
  // Another network's copy (ADR-0081): every write held, no history, nothing to start from here
  const remote = useShownNetwork();
  const held = remote ? readOnlyBlock(remote) : null;

  const onImport = isAdmin && spec.data ? () => page.setImportOpen(true) : null;
  const emptyAction = isAdmin && !remote && <FollowActions onImport={onImport} />;
  // An admin may delete a flavor whose file does not load, but not edit it
  const actions = !spec.isLoading && isAdmin && (spec.data || doesNotLoad(spec.error))
    ? {
        canEdit: !!spec.data,
        onImport,
        deleteBlocked: deleteBlockedReason(clusters.isLoading, clusters.data?.length ?? 0),
        deletePending: remove.isPending,
        onDelete: () => { remove.reset(); page.setDeleteOpen(true); },
        held,
      }
    : null;

  return (
    <div className="p-6 lg:p-8 max-w-5xl mx-auto space-y-6">
      <FlavorHeader specName={specName} description={spec.data?.metadata.description} actions={actions} />

      {page.deleteConflict && <StaleAlert message={STALE_SPEC} onReload={page.reloadAfterConflict} />}
      {spec.error && <ProblemList error={spec.error} title={specProblemTitle(spec.error)} />}
      {spec.data && (
        <WarningPanel
          title={`This flavor breaks ${plural(spec.data.warnings?.length ?? 0, "rule")}`}
          description="It still loads and its clusters still follow it, but saving it unchanged is refused, and a lock that breaks a rule is not enforced. Edit the flavor to fix it."
          lines={spec.data.warnings ?? []}
          data-testid="flavor-warnings"
        />
      )}

      <TabBar tabs={flavorTabs(clusters.data?.length, !remote)} active={tab} onChange={setTab} />

      {tab === "overview" && (spec.isLoading || spec.data) && (
        <OverviewTab spec={spec} clusters={clusters} rollout={page.rollout} onShowClusters={() => setTab("clusters")} />
      )}
      {tab === "clusters" && <ClustersTab specName={specName} clusters={clusters} emptyAction={emptyAction} />}
      {tab === "drift" && <DriftTab drift={page.drift} emptyAction={emptyAction} />}
      {tab === "history" && !remote && (
        <HistoryTab history={page.history} selectedSha={page.selectedSha} onSelect={page.setSelectedSha} atSha={page.atSha} />
      )}

      {onImport && <ImportClustersSheet flavor={specName} open={page.importOpen} onOpenChange={page.setImportOpen} />}

      <DeleteFlavorDialog
        open={page.deleteOpen}
        onOpenChange={page.setDeleteOpen}
        specName={specName}
        version={spec.data?.metadata.version}
        clusters={clusters}
        onConfirm={() => remove.mutate()}
        isPending={remove.isPending}
        error={remove.error}
      />
    </div>
  );
}
