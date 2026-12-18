"use client";

import { Info, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Hint } from "@/components/common/hint";
import { ClusterFileEditor } from "@/components/clusters/cluster-file-editor";
import { NodepoolsBoard } from "@/components/clusters/nodepools/board";
import { FrozenHint } from "@/components/freezes/frozen-hint";
import { useFrozen } from "@/components/freezes/use-freezes";
import type { NodepoolsView } from "@/lib/cluster-tabs";
import type { ClusterPageState } from "./use-cluster-page";
import type { ClusterWrites } from "./use-cluster-writes";

const TRIGGER = "px-3 text-xs transition-colors duration-100";

/** How the tab works, in its info mark: Scale now, or a draft for one merge request. */
const HOW = "− / + on a zone scales its NodePool now, one at a time, with no merge request. Edit nodepools drafts a change for one merge request.";

/**
 * The cluster page's Nodepools tab (ADR-0078), in place of the Nodes and
 * YAML tabs: two views of the cluster file, **Nodepools** (its logical
 * nodepools as they are now, each zone's size, health and Scale, an admin's
 * nodes) and **YAML** (the raw file: owner, mastertag, everything else).
 * **Edit nodepools** (an admin's; the header's Edit does the same) turns both
 * into the draft of one merge request (`ClusterFileEditor`), on the view
 * shown; Review & Submit opens it. Existing sizes stay Scale's in the draft.
 */
export function NodepoolsTab({ name, page, writes }: { name: string; page: ClusterPageState; writes: ClusterWrites }) {
  const { cluster, isLoading, isAdmin, mce, where, view, setView } = page;
  const frozen = useFrozen({ site: cluster?.site, mce: cluster?.mce });
  if (isLoading || !cluster) {
    return <Skeleton className="h-64 w-full rounded-xl" />;
  }
  const clusterName = cluster.hosted_cluster.cluster_name;
  if (writes.isEditing) {
    return (
      <Card className="border-dashed border-primary/40 py-0" data-testid="nodepools-draft">
        <CardContent className="p-0">
          <ClusterFileEditor
            value={writes.editYaml}
            onChange={writes.setEditYaml}
            mce={mce}
            base={writes.editBase?.yaml ?? ""}
            clusterName={clusterName}
            source={{ name, where, mce, clusterName, flavor: cluster.metadata.spec_name ?? null }}
            initialView={view === "yaml" ? "yaml" : undefined}
          />
        </CardContent>
      </Card>
    );
  }
  return (
    <Tabs value={view} onValueChange={(next) => setView(next as NodepoolsView)} className="gap-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <TabsList aria-label="View">
          <TabsTrigger value="nodepools" className={TRIGGER} data-testid="nodepools-view-nodepools">Nodepools</TabsTrigger>
          <TabsTrigger value="yaml" className={TRIGGER} data-testid="nodepools-view-yaml">YAML</TabsTrigger>
        </TabsList>
        {view === "nodepools" && isAdmin && (
          <Hint label="How sizes change" hint={HOW} className="text-muted-foreground" testId="nodepools-how">
            <Info className="size-3.5" aria-hidden />
          </Hint>
        )}
        {isAdmin && (
          <span className="ml-auto">
            <FrozenHint freeze={frozen}>
              <Button type="button" variant="outline" size="sm" onClick={writes.handleStartEdit} disabled={frozen !== null} data-testid="nodepools-edit">
                <Pencil aria-hidden />
                Edit nodepools
              </Button>
            </FrozenHint>
          </span>
        )}
      </div>
      <TabsContent value="nodepools">
        <NodepoolsBoard
          name={name}
          where={where}
          isAdmin={isAdmin}
          yaml={cluster.yaml}
          flavor={cluster.metadata.spec_name ?? null}
          status={page.liveStatus.data}
          kv={cluster.kind === "kv"}
        />
      </TabsContent>
      <TabsContent value="yaml">
        <pre
          className="max-h-[600px] overflow-auto rounded-xl bg-zinc-950 p-4 font-mono text-xs leading-5 text-zinc-200"
          data-testid="nodepools-yaml"
        >
          {cluster.yaml}
        </pre>
      </TabsContent>
    </Tabs>
  );
}
