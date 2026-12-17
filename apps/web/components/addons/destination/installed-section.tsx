"use client";

import { Layers, Package } from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { ArgoNote, UpgradeCheckPanel } from "@/components/addons/destination-header";
import { InstalledChartCard, type DestinationRef } from "@/components/addons/installed-chart/installed-chart-card";
import { chartKey } from "@/components/addons/bulk-install";
import type { DestinationCharts } from "@/types/day2";
import { groupByTeam } from "./model";
import { SectionHeading, TeamHeading } from "./parts";
import type { DestinationChartsState } from "./use-destination-charts";

/** The charts deployed to the destination, by team, the fleet defaults excluded here, and the upgrade check. */
export function InstalledSection({ state, data, destination }: { state: DestinationChartsState; data: DestinationCharts; destination: DestinationRef }) {
  const { installed, available, canWrite, catalog, charts, accessOf, reasonOf, removeBlockOf, showOpened } = state;
  return (
    <section className="space-y-4" aria-label="Installed">
      <SectionHeading title="Installed" count={installed.length} />
      <ArgoNote note={data.argocd_note} />
      {installed.length === 0 ? (
        <EmptyState
          icon={Package}
          bordered
          title={`No team deploys a chart to ${data.cluster} yet`}
          description={
            available.length === 0
              ? undefined
              : canWrite
                ? "Install one from the Available charts below."
                : "The charts that can be installed here are listed under Available below."
          }
          data-testid="installed-empty"
        />
      ) : (
        <div className="space-y-6">
          {groupByTeam(installed).map(([team, items]) => (
            <div key={team} className="space-y-2">
              <TeamHeading team={team} count={items.length} readOnlyReason={reasonOf(team)} />
              <div className="space-y-2 pl-5">
                {[...items]
                  .sort((a, b) => Number(a.source === "fleet-default") - Number(b.source === "fleet-default") || a.name.localeCompare(b.name))
                  .map((chart) => (
                    <InstalledChartCard
                      key={chartKey(chart)}
                      chart={chart}
                      destination={destination}
                      catalog={catalog.data?.find((e) => chartKey(e) === chartKey(chart))}
                      isAdmin={canWrite && accessOf(team).writable}
                      lastOfTeam={items.filter((c) => c.source === "cluster").length === 1}
                      removeBlock={removeBlockOf(chart)}
                      onOpened={showOpened}
                      reloadChart={async () =>
                        (await charts.refetch()).data?.installed.find((c) => chartKey(c) === chartKey(chart))
                      }
                    />
                  ))}
              </div>
            </div>
          ))}
        </div>
      )}
      {data.excluded.length > 0 && (
        <div className="space-y-1.5 rounded-xl border bg-muted/20 p-4">
          <p className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
            <Layers className="h-3.5 w-3.5" />
            Fleet defaults excluded here by exclusions.yaml
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {data.excluded.map((e) => (
              <li key={`${chartKey(e)}|${e.scope}`} className="rounded-md border bg-card px-2 py-0.5 font-mono text-[11px]">
                {e.team}/{e.name} <span className="text-muted-foreground">· {e.scope}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {data.kind !== "hub" && <UpgradeCheckPanel clusterId={data.id} from={data.ocp_version} />}
    </section>
  );
}
