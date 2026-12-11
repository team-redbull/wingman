"use client";

import Link from "next/link";
import { ArrowLeft, ExternalLink, RefreshCw } from "lucide-react";
import { candidatesOf, problemOf } from "@/lib/day2";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ProblemList } from "@/components/common/problem-list";
import { FindingsList } from "@/components/addons/findings";
import { DestinationFacts } from "@/components/addons/destination-header";
import { BulkInstallBar, BulkInstallDialog } from "@/components/addons/bulk-install";
import { ChangeResultPanel } from "@/components/addons/change-result";
import { AvailableSection } from "./available-section";
import { InstalledSection } from "./installed-section";
import { CandidatePicker, ChartsSkeleton } from "./parts";
import { useDestinationCharts, type DestinationChartsState } from "./use-destination-charts";

/** The page's title, facts, and its GitLab and Refresh buttons. */
function ChartsHeader({ state }: { state: DestinationChartsState }) {
  const { key, data, dest, charts, catalog, groupUrl, isFetching } = state;
  return (
    <header className="flex flex-wrap items-start gap-3">
      <Link href={state.backHref} className={buttonVariants({ variant: "ghost", size: "icon" })} aria-label="Back">
        <ArrowLeft className="h-4 w-4" />
      </Link>
      <div className="min-w-0 flex-1 basis-60 space-y-1">
        <h1 className="break-words text-2xl font-bold tracking-tight" style={{ fontFamily: "var(--font-heading, var(--font-sans))" }}>
          {data?.cluster ?? key}
          <span className="text-muted-foreground"> · Charts</span>
        </h1>
        {data ? (
          <DestinationFacts charts={data} destination={dest} />
        ) : (
          !charts.error && <Skeleton className="h-4 w-72" />
        )}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {groupUrl && (
          <a
            href={groupUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1.5")}
            title="The team repos in GitLab"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            GitLab
          </a>
        )}
        <button
          type="button"
          onClick={() => {
            void charts.refetch();
            void catalog.refetch();
          }}
          disabled={isFetching}
          className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1.5")}
        >
          <RefreshCw className={cn("h-3.5 w-3.5", isFetching && "animate-spin")} />
          Refresh
        </button>
      </div>
    </header>
  );
}

/** What the page shows under its header: a refusal (or the names an ambiguous one could mean), a skeleton, or the charts. */
function ChartsBody({ state }: { state: DestinationChartsState }) {
  const { key, mce, charts, all, data, ref, catalog, home } = state;
  if (charts.error) {
    const problem = problemOf(charts.error);
    const fromList = (all.data ?? []).filter((d) => d.name === key && (!mce || d.mce === mce)).map((d) => d.id);
    const candidates = candidatesOf(problem).length > 0 ? candidatesOf(problem) : fromList;
    return candidates.length > 1 ? (
      <CandidatePicker name={key} candidates={candidates} />
    ) : (
      <div className="space-y-3">
        <ProblemList error={charts.error} title={`The charts of ${key} could not be loaded`} />
        <Link href={home.href} className={buttonVariants({ variant: "outline", size: "sm" })}>
          {home.label}
        </Link>
      </div>
    );
  }
  if (!data || !ref || catalog.isLoading) return <ChartsSkeleton />;
  return (
    <div className="space-y-10">
      <InstalledSection state={state} data={data} destination={ref} />
      <AvailableSection state={state} destination={ref} />
    </div>
  );
}

/**
 * A destination's charts (ADR-0020, ADR-0022): what each team deploys to it,
 * with its values and layers, and what the catalog can install there, one
 * chart or several at once. `destinationKey` is an id or a bare name.
 */
export function DestinationChartsPage({ destinationKey }: { destinationKey: string }) {
  const state = useDestinationCharts(destinationKey);
  const { data, ref, selected, isAdmin, writable, opened } = state;
  return (
    <div className={cn("mx-auto max-w-4xl space-y-6 p-6 lg:p-8", selected.size > 0 && "pb-24")}>
      <ChartsHeader state={state} />

      {opened && <ChangeResultPanel changes={opened} onDismiss={() => state.setOpened(null)} />}

      {data && (
        <>
          <FindingsList findings={data.warnings} showContext />
          {isAdmin && !writable && (
            <p className="rounded-lg border border-status-warning/30 bg-status-warning/8 px-3 py-2 text-xs text-status-warning-fg">
              {data.cluster}&apos;s env is unknown, so Wingman cannot write to it: place it in a team repo first.
            </p>
          )}
        </>
      )}

      <ChartsBody state={state} />

      {ref && (
        <>
          <BulkInstallBar count={selected.size} onClear={state.clearSelection} onInstall={() => state.setBulkOpen(true)} />
          <BulkInstallDialog
            open={state.bulkOpen}
            onOpenChange={state.setBulkOpen}
            entries={state.selectedEntries}
            choices={state.choices}
            onChoiceChange={(k, choice) => state.setChoices((prev) => ({ ...prev, [k]: choice }))}
            destination={ref}
            onOpened={(changes) => {
              state.showOpened(changes);
              state.clearSelection();
            }}
          />
        </>
      )}
    </div>
  );
}
