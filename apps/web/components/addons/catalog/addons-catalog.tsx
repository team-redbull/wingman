"use client";

import Link from "next/link";
import { Package, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, NoMatches } from "@/components/common/empty-state";
import { ProblemList } from "@/components/common/problem-list";
import { ChangeResultPanel } from "@/components/addons/change-result";
import type { CatalogEntry } from "@/types/day2";
import { CatalogToolbar } from "./catalog-toolbar";
import { catalogSummary } from "./model";
import { TeamSection } from "./team-section";
import { useAddonsCatalog } from "./use-addons-catalog";

function CatalogHeader({ entries, isLoading, isFetching, onRefresh }: {
  entries: CatalogEntry[] | undefined;
  isLoading: boolean;
  isFetching: boolean;
  onRefresh: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight" style={{ fontFamily: "var(--font-heading, var(--font-sans))" }}>
          Addon Catalog
        </h1>
        {isLoading ? (
          <Skeleton className="mt-1.5 h-4 w-56" />
        ) : (
          <p className="mt-0.5 text-sm text-muted-foreground">
            {entries ? catalogSummary(entries) : "The charts the team repos offer"}
          </p>
        )}
      </div>
      <button
        type="button"
        onClick={onRefresh}
        disabled={isFetching}
        className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1.5")}
      >
        <RefreshCw className={cn("h-3.5 w-3.5", isFetching && "animate-spin")} />
        Refresh
      </button>
    </div>
  );
}

/** Two teams of three cards. */
function CatalogSkeleton() {
  return (
    <div className="space-y-6">
      {Array.from({ length: 2 }).map((_, i) => (
        <div key={i} className="space-y-3">
          <Skeleton className="h-5 w-32" />
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 3 }).map((_, j) => <Skeleton key={j} className="h-28 rounded-xl" />)}
          </div>
        </div>
      ))}
    </div>
  );
}

function NoCharts() {
  return (
    <EmptyState
      icon={Package}
      bordered
      title="No charts yet"
      description={
        <>
          A team&apos;s add-ons appear here once its repo has <code>operators/&lt;chart&gt;/</code>: an admin adds one
          with New add-on on the team.
        </>
      }
      data-testid="catalog-empty"
    />
  );
}

/**
 * The add-on catalog (ADR-0043, ADR-0053): what each team offers, and where a
 * team admin adds an add-on and edits it (its deploy config and Sig values,
 * `operators/<chart>/`). An add-on's page (Defaults & overrides) has its
 * fleet defaults, which destinations they reach and each destination's
 * overrides. Installing one on a cluster is on that cluster's page. `only`
 * (the page's `?team=`) shows one team.
 */
export function AddonsCatalog({ only }: { only: string | null }) {
  const page = useAddonsCatalog(only);
  const { catalog } = page;
  const total = catalog.data?.length ?? 0;

  return (
    <div className="mx-auto max-w-6xl space-y-6 p-6 lg:p-8">
      <CatalogHeader entries={catalog.data} isLoading={catalog.isLoading} isFetching={catalog.isFetching} onRefresh={page.refresh} />
      <CatalogToolbar search={page.search} onSearch={page.setSearch} sort={page.sort} onSort={page.setSort} />

      {only && (
        <p className="text-xs text-muted-foreground" data-testid="team-filter">
          Showing <strong>{only}</strong> only ·{" "}
          <Link href="/addons" className="underline hover:text-foreground">
            every team
          </Link>
        </p>
      )}
      {page.opened && <ChangeResultPanel changes={page.opened} onDismiss={page.dismissOpened} />}
      {page.fleetError && <ProblemList error={page.fleetError} title="The fleet defaults could not be loaded" />}

      {catalog.error ? (
        <ProblemList error={catalog.error} title="The catalog could not be loaded" />
      ) : catalog.isLoading ? (
        <CatalogSkeleton />
      ) : page.teams.length === 0 && total > 0 ? (
        <NoMatches what="charts" onClear={() => page.setSearch("")} clearLabel="Clear search" bordered />
      ) : (
        <div className="space-y-8">
          {total === 0 && <NoCharts />}
          {page.teams.map(([team, entries]) => (
            <TeamSection
              key={team}
              team={team}
              entries={entries}
              fleetDefaults={page.fleetOf(team)}
              readOnly={page.readOnlyOf(team)}
              onOpened={page.onOpened}
            />
          ))}
        </div>
      )}
    </div>
  );
}
