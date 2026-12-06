"use client";

import { isApiError } from "@/lib/api-client";
import { writeErrorTitle } from "@/lib/write-errors";
import { ProblemList } from "@/components/common/problem-list";
import { StaleAlert } from "@/components/common/stale-alert";
import { BRANCH_MOVED } from "./model";

export function ActionError({ error, onReload }: { error: unknown; onReload: () => void }) {
  if (isApiError(error, "REVISION_CONFLICT")) {
    return <StaleAlert message={BRANCH_MOVED} onReload={onReload} />;
  }
  if (isApiError(error, "SELF_APPROVAL")) {
    return <ProblemList error={error} title="You requested this change, so another admin must approve it." />;
  }
  if (isApiError(error, "NOT_MERGEABLE")) {
    return <ProblemList error={error} title="GitLab cannot merge this MR right now" />;
  }
  return <ProblemList error={error} title={writeErrorTitle(error, "The action failed")} />;
}
