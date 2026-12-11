"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ProblemList } from "@/components/common/problem-list";
import { FindingsList } from "@/components/addons/findings";
import { ValuesEditor } from "@/components/addons/values-editor";
import { DeploySummary, ValueLayers } from "@/components/addons/value-layers";
import { VersionField } from "@/components/addons/version-field";
import type { CatalogEntry, InstalledChart } from "@/types/day2";
import type { DestinationRef } from "./installed-chart-card";
import type { InstalledChartState } from "./use-installed-chart";

/** The Layers tab while the preview loads: rows shaped like `ValueLayers`'. */
function LayersSkeleton() {
  return (
    <div className="divide-y overflow-hidden rounded-lg border" aria-busy="true" data-testid="layers-loading">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="grid grid-cols-[1.5rem_8.5rem_minmax(0,1fr)_auto] items-center gap-2 px-3 py-2">
          <Skeleton className="h-3 w-3" />
          <Skeleton className="h-4 w-16 rounded-full" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-12" />
        </div>
      ))}
    </div>
  );
}

/** The expanded card: its findings, and the Values (an admin's editor), Layers and Deployment tabs. */
export function ChartBody({
  chart,
  destination,
  catalog,
  isAdmin,
  state,
}: {
  chart: InstalledChart;
  destination: DestinationRef;
  catalog: CatalogEntry | undefined;
  isAdmin: boolean;
  state: InstalledChartState;
}) {
  const { fleetDefault, preview, data, inherited, chosenVersion, valuesEdited, versionChanged, canSubmit, pinBlocked } = state;
  const hasYamlError = chart.parse_errors.length > 0;
  return (
    <div className="space-y-4 border-t bg-muted/10 p-4">
      <FindingsList findings={chart.warnings} showContext />
      {hasYamlError && isAdmin && (
        <p className="text-xs text-muted-foreground">
          {chart.override_path} does not parse; saving replaces it with what you write here.
        </p>
      )}
      {preview.error && !data ? (
        <ProblemList error={preview.error} title="The values could not be loaded" />
      ) : (
        <Tabs defaultValue="values">
          <TabsList>
            <TabsTrigger value="values">Values</TabsTrigger>
            <TabsTrigger value="layers">Layers</TabsTrigger>
            <TabsTrigger value="deploy">Deployment</TabsTrigger>
          </TabsList>
          <TabsContent value="values" className="space-y-3 pt-2">
            {isAdmin && !fleetDefault && catalog && catalog.available_versions.length > 0 && data && (
              <VersionField
                versions={catalog.available_versions}
                inherited={inherited}
                pinned={chart.pinned}
                value={chosenVersion}
                onChange={(v) => {
                  state.setVersion(v === chart.version ? null : v);
                  state.setEmergencyPin(false);
                }}
                emergencyPin={state.emergencyPin}
                onEmergencyPinChange={state.setEmergencyPin}
                clusterName={destination.name}
              />
            )}
            <ValuesEditor
              preview={data}
              loading={preview.isLoading}
              stale={preview.stale}
              file={{ role: fleetDefault ? "fleet-target" : "cluster", path: chart.override_path }}
              draft={state.draft}
              baseline={state.session.baseline}
              onDraftChange={isAdmin ? state.setDraft : undefined}
            />
            {isAdmin && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => state.setReviewOpen(true)}
                  disabled={!canSubmit || preview.stale}
                  title={!canSubmit ? (pinBlocked ? "Confirm the emergency pin first" : "No changes yet") : undefined}
                  className="inline-flex h-7 items-center rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground transition-[background-color,transform] duration-150 hover:bg-primary/90 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Review update
                </button>
                {(valuesEdited || versionChanged) && (
                  <button
                    type="button"
                    onClick={() => state.restart(chart)}
                    className="h-7 rounded-lg px-2 text-xs text-muted-foreground transition-colors hover:text-foreground"
                  >
                    Discard changes
                  </button>
                )}
              </div>
            )}
          </TabsContent>
          <TabsContent value="layers" className="pt-2">
            {data ? <ValueLayers preview={data} editedPath={chart.override_path} /> : <LayersSkeleton />}
          </TabsContent>
          <TabsContent value="deploy" className="pt-2">
            <DeploySummary deploy={chart.deploy} />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
