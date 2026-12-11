"use client";

import { Package, PackageCheck } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/common/empty-state";
import { ProblemList } from "@/components/common/problem-list";
import { AvailableChartCard } from "@/components/addons/available-chart-card";
import { chartKey } from "@/components/addons/bulk-install";
import type { DestinationRef } from "@/components/addons/installed-chart/installed-chart-card";
import { groupByTeam } from "./model";
import { SectionHeading, TeamHeading } from "./parts";
import type { DestinationChartsState } from "./use-destination-charts";

/** The catalog's charts not installed here, by team, each installable on its own or selected for a bulk install. */
export function AvailableSection({ state, destination }: { state: DestinationChartsState; destination: DestinationRef }) {
  const { catalog, available, canWrite, selectable, selected, setSelected, clearSelection, excludedKeys, accessOf, reasonOf } = state;
  if (!catalog.data) {
    return (
      <section className="space-y-4" aria-label="Available">
        <SectionHeading title="Available" />
        {catalog.error ? (
          <ProblemList error={catalog.error} title="The catalog could not be loaded, so the charts to install are unknown" />
        ) : (
          <Skeleton className="h-14 rounded-xl" />
        )}
      </section>
    );
  }
  if (available.length === 0) {
    return (
      <section className="space-y-4" aria-label="Available">
        <SectionHeading title="Available" count={0} />
        {catalog.data.length === 0 ? (
          <EmptyState
            icon={Package}
            bordered
            title="The catalog is empty"
            description={
              <>
                A team&apos;s charts appear here once its repo has <code>operators/&lt;chart&gt;/</code>.
              </>
            }
            data-testid="available-empty"
          />
        ) : (
          <EmptyState
            icon={PackageCheck}
            bordered
            title="Every catalog chart is installed here"
            data-testid="available-empty"
          />
        )}
      </section>
    );
  }
  return (
    <section className="space-y-4" aria-label="Available">
      <SectionHeading title="Available" count={available.length}>
        {canWrite && selectable.length > 0 && (
          <button
            type="button"
            onClick={() =>
              selected.size === selectable.length
                ? clearSelection()
                : setSelected(new Set(selectable.map(chartKey)))
            }
            className="text-xs text-muted-foreground transition-colors hover:text-primary"
          >
            {selected.size === selectable.length ? "Deselect all" : "Select all"}
          </button>
        )}
      </SectionHeading>
      <div className="space-y-6">
        {groupByTeam(available).map(([team, items]) => (
          <div key={team} className="space-y-2">
            <TeamHeading team={team} count={items.length} readOnlyReason={reasonOf(team)} />
            <div className="space-y-2 pl-5">
              {items.map((entry) => (
                <AvailableChartCard
                  key={chartKey(entry)}
                  entry={entry}
                  destination={destination}
                  isAdmin={canWrite}
                  readOnlyReason={accessOf(team).reason}
                  excludedHere={excludedKeys.has(chartKey(entry))}
                  selected={selected.has(chartKey(entry))}
                  onSelectChange={(on) => state.toggle(entry, on)}
                  selecting={selected.size > 0}
                  onOpened={state.showOpened}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
