"use client";

import { useMemo } from "react";
import { CheckCircle2 } from "lucide-react";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { Skeleton } from "@/components/ui/skeleton";
import { ProblemList } from "@/components/common/problem-list";
import { RefreshButton } from "@/components/common/refresh-button";
import { Pagination } from "@/components/common/pagination";
import { EmptyState, NoMatches } from "@/components/common/empty-state";
import { useBothServices } from "@/hooks/use-both-services";
import { useListState } from "@/hooks/use-list-state";
import { mrKey } from "@/lib/approvals";
import { useAuthStore } from "@/stores/auth-store";
import type { MRDetail } from "@/types";
import { ApprovalRow } from "./approval-row";
import { ApprovalsFilterBar } from "./approvals-filters";
import { approvalsMatching, UNFILTERED } from "./model";

const HEADING = "text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide";
const createdAt = (mr: MRDetail) => mr.created_at;

function LoadingRows() {
  return Array.from({ length: 4 }).map((_, i) => (
    <tr key={i}>
      {Array.from({ length: 5 }).map((_, j) => (
        <td key={j} className="px-4 py-3">
          <Skeleton className="h-4 w-full" />
        </td>
      ))}
    </tr>
  ));
}

/**
 * The merge requests waiting for a review, from both services (day1 lists
 * the day1 and specs repos, day2 every team repo), newest first, filtered
 * (model.ts) and paged (useListState).
 */
export function ApprovalsList() {
  const username = useAuthStore((s) => s.user?.username);
  const list = useListState({ filters: UNFILTERED });
  const mrs = useBothServices(day1Keys.approvals.list, day1Api.approvals.list, createdAt, 15_000);
  const filtered = useMemo(() => approvalsMatching(mrs.all, list.filters), [mrs.all, list.filters]);
  const total = mrs.all.length;

  return (
    <div className="p-6 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1
            className="text-2xl font-bold tracking-tight"
            style={{ fontFamily: "var(--font-heading, var(--font-sans))" }}
          >
            Pending Approvals
          </h1>
          {mrs.loading ? (
            <Skeleton className="mt-1.5 h-4 w-56" />
          ) : (
            <p className="text-sm text-muted-foreground mt-0.5">
              {mrs.unknown
                ? "Merge requests awaiting review"
                : `${filtered.length}${list.hasActive ? ` of ${total}` : ""} merge request${total !== 1 ? "s" : ""} awaiting review`}
            </p>
          )}
        </div>
        <RefreshButton queryKey={day1Keys.approvals.all} fetching={mrs.fetching} title="Refresh approvals" />
      </div>

      <ApprovalsFilterBar list={list} total={filtered.length} />

      {mrs.day1Error && <ProblemList error={mrs.day1Error} title="Day1 and spec MRs could not be loaded" />}
      {mrs.day2Error && <ProblemList error={mrs.day2Error} title="Day2 team MRs could not be loaded" />}

      {/* A source failed and the others hold nothing: the problems above are the whole answer */}
      {!mrs.unknown && (
        <div className="bg-card rounded-xl border shadow-sm overflow-x-auto" data-testid="approvals-table">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/30">
                <th className={HEADING}>Title</th>
                <th className={HEADING}>Repo</th>
                <th className={HEADING}>Author</th>
                <th className={HEADING}>Created</th>
                <th className="w-10 px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {mrs.loading
                ? <LoadingRows />
                : list.pageOf(filtered).map((mr) => <ApprovalRow key={mrKey(mr)} mr={mr} username={username} />)}
              {!mrs.loading && total === 0 && !mrs.day1Error && !mrs.day2Error && (
                <tr>
                  <td colSpan={5}>
                    <EmptyState
                      icon={CheckCircle2}
                      tone="success"
                      title="All caught up"
                      description="No merge request is waiting for an approval."
                      data-testid="approvals-empty"
                    />
                  </td>
                </tr>
              )}
              {!mrs.loading && total > 0 && filtered.length === 0 && (
                <tr>
                  <td colSpan={5}>
                    <NoMatches what="merge requests" onClear={list.clear} data-testid="approvals-no-matches" />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <Pagination page={list.page} pageSize={list.pageSize} total={filtered.length} onPage={list.setPage} />
    </div>
  );
}
