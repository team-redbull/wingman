"use client";

import { useMemo, useState } from "react";
import { GitCommitHorizontal, GitPullRequest } from "lucide-react";
import { EmptyState, NoMatches } from "@/components/common/empty-state";
import { Pagination } from "@/components/common/pagination";
import { ProblemList } from "@/components/common/problem-list";
import { RefreshButton } from "@/components/common/refresh-button";
import { useBothServices } from "@/hooks/use-both-services";
import { useListState } from "@/hooks/use-list-state";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { mrKey } from "@/lib/approvals";
import type { CommitRecord, MRDetail } from "@/types";
import { AuditEntries } from "./audit-entries";
import { AuditFilterBar } from "./audit-filters";
import { AuditTabs } from "./audit-tabs";
import { CommitRow } from "./commit-row";
import { commitsMatching, mrsMatching, UNFILTERED, type AuditTab } from "./model";
import { MRRow } from "./mr-row";

const STALE_MS = 30_000;
const commitDate = (c: CommitRecord) => c.authored_date;
const mrDate = (mr: MRDetail) => mr.created_at;

/**
 * The audit log: the commits and the merge requests of the day1, specs and
 * day2 team repos, a tab each, filtered (model.ts) and paged (useListState);
 * a row opens its diff. Changing the tab goes back to the first page.
 */
export function AuditLog() {
  const [tab, setTab] = useState<AuditTab>("commits");
  const list = useListState({ filters: UNFILTERED });
  const commits = useBothServices(day1Keys.audit.commits, day1Api.audit.commits, commitDate, STALE_MS);
  const mrs = useBothServices(day1Keys.audit.mergeRequests, day1Api.audit.mergeRequests, mrDate, STALE_MS);

  const filteredCommits = useMemo(() => commitsMatching(commits.all, list.filters), [commits.all, list.filters]);
  const filteredMrs = useMemo(() => mrsMatching(mrs.all, list.filters), [mrs.all, list.filters]);
  const shown = tab === "commits" ? filteredCommits : filteredMrs;

  const tabs = [
    { id: "commits" as const, label: "Commits", count: commits.loading || commits.unknown ? null : filteredCommits.length },
    { id: "mrs" as const, label: "Merge Requests", count: mrs.loading || mrs.unknown ? null : filteredMrs.length },
  ];

  return (
    <div className="p-6 lg:p-8 max-w-4xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1
            className="text-2xl font-bold tracking-tight"
            style={{ fontFamily: "var(--font-heading, var(--font-sans))" }}
          >
            Audit Log
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Changes across the day1, specs and day2 team repos — click any entry to view its diff
          </p>
        </div>
        <RefreshButton queryKey={day1Keys.audit.all} fetching={commits.fetching || mrs.fetching} title="Refresh audit log" />
      </div>

      <AuditTabs tabs={tabs} active={tab} onChange={(next) => { setTab(next); list.setPage(1); }} />

      <AuditFilterBar tab={tab} list={list} total={shown.length} />

      {tab === "commits" && commits.day1Error && <ProblemList error={commits.day1Error} title="Day1 and spec commits could not be loaded" />}
      {tab === "commits" && commits.day2Error && <ProblemList error={commits.day2Error} title="Day2 team commits could not be loaded" />}
      {tab === "mrs" && mrs.day1Error && <ProblemList error={mrs.day1Error} title="Day1 and spec MRs could not be loaded" />}
      {tab === "mrs" && mrs.day2Error && <ProblemList error={mrs.day2Error} title="Day2 team MRs could not be loaded" />}

      {tab === "commits" && !commits.unknown && (
        <AuditEntries
          loading={commits.loading}
          rows={list.pageOf(filteredCommits).map((c) => <CommitRow key={`${c.repo}-${c.team ?? ""}-${c.id}`} commit={c} />)}
          anyAtAll={commits.all.length > 0}
          noMatches={<NoMatches what="commits" onClear={list.clear} data-testid="audit-commits-no-matches" />}
          empty={
            <EmptyState
              icon={GitCommitHorizontal}
              title="No commits yet"
              description="Commits to the day1, specs and day2 team repos are listed here."
              data-testid="audit-commits-empty"
            />
          }
        />
      )}

      {tab === "mrs" && !mrs.unknown && (
        <AuditEntries
          loading={mrs.loading}
          rows={list.pageOf(filteredMrs).map((mr) => <MRRow key={mrKey(mr)} mr={mr} />)}
          anyAtAll={mrs.all.length > 0}
          noMatches={<NoMatches what="merge requests" onClear={list.clear} data-testid="audit-mrs-no-matches" />}
          empty={
            <EmptyState
              icon={GitPullRequest}
              title="No merge requests yet"
              description="Merge requests in the day1, specs and day2 team repos are listed here."
              data-testid="audit-mrs-empty"
            />
          }
        />
      )}

      <Pagination page={list.page} pageSize={list.pageSize} total={shown.length} onPage={list.setPage} />
    </div>
  );
}
