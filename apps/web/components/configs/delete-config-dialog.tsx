"use client";

import { CircleCheck, History } from "lucide-react";
import { ProblemList } from "@/components/common/problem-list";
import { ReviewDialog } from "@/components/common/review-dialog";
import { isApiError } from "@/lib/api-client";
import { changedAgo, shownName } from "@/lib/configs";
import type { ConfigItem } from "@/types";
import { useDeleteConfig } from "./use-configs";

/** Why it was not deleted, in a few words. */
function refusal(error: unknown): string {
  if (isApiError(error, "CONFIG_IN_USE")) return "Not deleted: something uses it now";
  if (isApiError(error, "REVISION_CONFLICT")) return "Not deleted: the file changed since this page read it";
  return "Not deleted";
}

/**
 * Delete a config nothing uses (ADR-0077): one merge request that removes
 * its file, approved by another admin. Day1 checks again as it opens it,
 * and a refusal names what uses the file now.
 */
export function DeleteConfigDialog({ config, lastCommitId, onClose }: {
  config: ConfigItem;
  lastCommitId: string | null;
  onClose: () => void;
}) {
  const write = useDeleteConfig(onClose);
  const change = config.last_change;
  const left = config.state === "orphaned";
  return (
    <ReviewDialog
      open
      onOpenChange={(open) => { if (!open && !write.isPending) onClose(); }}
      title={`Delete ${shownName(config)}?`}
      description="Opens a merge request that deletes the file. Another admin approves it; nothing is deleted until it merges."
      onConfirm={() => write.mutate({ path: config.path, lastCommitId })}
      isPending={write.isPending}
      confirmLabel="Open MR"
      confirmVariant="destructive"
      // Something names it now: asking again cannot succeed until that changes
      confirmDisabled={isApiError(write.error, "CONFIG_IN_USE")}
    >
      <ul className="grid gap-1.5 rounded-lg border bg-muted/30 px-3.5 py-3 text-sm" data-testid="delete-config-facts">
        <li className="font-mono text-[12px] text-foreground">{config.path}</li>
        <li className="flex items-start gap-2 text-muted-foreground">
          <CircleCheck aria-hidden className="mt-0.5 size-3.5 shrink-0 text-status-ready-fg" />
          {left
            ? `Left by ${config.cluster}: that cluster has no file, and nothing else names it.`
            : "Nothing names it: no cluster, flavor, open MR, policy or default."}
        </li>
        {change && (
          <li className="flex items-start gap-2 text-muted-foreground">
            <History aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span>Changed {changedAgo(change.at)} by {change.author}: {change.title}</span>
          </li>
        )}
      </ul>
      {write.error != null && <ProblemList error={write.error} title={refusal(write.error)} className="mt-3" />}
    </ReviewDialog>
  );
}
