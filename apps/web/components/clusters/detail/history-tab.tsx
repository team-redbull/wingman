"use client";

import { CommitList } from "@/components/clusters/commit-list";
import type { ClusterPageState } from "./use-cluster-page";

/** The History tab: the cluster file's commits in the day1 repo, and its add-on values' in the team repos. */
export function HistoryTab({ page }: { page: ClusterPageState }) {
  const { mounted, day1History, day2History } = page;
  return (
    <>
      <div>
        <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">
          Cluster file (day1 repo)
        </h3>
        <CommitList
          commits={mounted ? day1History.data : undefined}
          isLoading={!mounted || day1History.isLoading}
          error={day1History.error}
          errorTitle="The cluster file's history could not be loaded"
          empty={{
            title: "No history yet",
            description: "No commit to this cluster file was found in the day1 repo.",
            testId: "history-day1-empty",
          }}
        />
      </div>
      <div>
        <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">
          Addon values (day2 team repos)
        </h3>
        <CommitList
          commits={mounted ? day2History.data : undefined}
          isLoading={!mounted || day2History.isLoading}
          error={day2History.error}
          errorTitle="The addon values' history could not be loaded"
          empty={{
            title: "No addon value changes yet",
            description: "No team repo has a commit to this cluster's addon values.",
            testId: "history-day2-empty",
          }}
          teamColumn
        />
      </div>
    </>
  );
}
