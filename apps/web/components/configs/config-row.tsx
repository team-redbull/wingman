"use client";

import Link from "next/link";
import { ChevronRight, Trash2 } from "lucide-react";
import { Hint } from "@/components/common/hint";
import { IconAction } from "@/components/common/icon-action";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@/components/ui/collapsible";
import { approvalHref } from "@/lib/approvals";
import { canDelete, changedAgo, shownName, usedBySummary } from "@/lib/configs";
import { cn } from "@/lib/utils";
import type { ConfigItem } from "@/types";
import { UsedBy } from "./used-by";

const TAG = "max-w-56 shrink-0 truncate rounded-full px-2 py-0.5 text-[11px] font-medium";
const UNUSED = "bg-status-warning/12 text-status-warning-fg";

/** What the row says on its right: who uses it, or a tag (unused, left behind, being deleted). */
function State({ config }: { config: ConfigItem }) {
  const id = `config-${config.path}`;
  if (config.deleting) {
    const mr = config.deleting;
    return (
      <Link href={approvalHref(mr)} className={cn(TAG, "bg-status-deleting/12 text-status-deleting-fg hover:underline")} data-testid={`${id}-deleting`}>
        Deleting · !{mr.iid}
      </Link>
    );
  }
  if (config.state === "orphaned") {
    return (
      <Hint hint={`No cluster ${config.cluster} has a file on main or in an open MR, and nothing else names it.`} className={cn(TAG, UNUSED)} testId={`${id}-state`}>
        Left by a deleted cluster
      </Hint>
    );
  }
  if (config.state === "unused") {
    return (
      <Hint hint="No cluster, flavor, open MR, policy or default names it." className={cn(TAG, UNUSED)} testId={`${id}-state`}>
        Unused
      </Hint>
    );
  }
  return (
    <span className="shrink-0 text-xs tabular-nums text-muted-foreground" data-testid={`${id}-used`}>
      {usedBySummary(config)}
    </span>
  );
}

/** When its file last changed, in a word; who and why in the hint. */
function Changed({ config }: { config: ConfigItem }) {
  const change = config.last_change;
  if (!change) return <span className="hidden w-20 shrink-0 sm:block" aria-hidden />;
  return (
    <Hint
      hint={`Changed ${changedAgo(change.at)} by ${change.author}: ${change.title} (${change.short_id})`}
      className="hidden w-20 shrink-0 justify-end text-xs tabular-nums text-muted-foreground sm:inline-flex"
      testId={`config-${config.path}-changed`}
    >
      {changedAgo(change.at)}
    </Hint>
  );
}

/** The name and the file, on two quiet lines. */
function Name({ config }: { config: ConfigItem }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block truncate font-mono text-[13px] font-medium">{shownName(config)}</span>
      <span className="block truncate font-mono text-[11px] text-muted-foreground">{config.path}</span>
    </span>
  );
}

/**
 * One config file (ADR-0077): its name and path, who uses it (opened for
 * the list, linked) or a tag when nothing does, when it last changed, and
 * Delete for one nothing uses. A replaced config says by which policy.
 */
export function ConfigRow({ config, onDelete }: { config: ConfigItem; onDelete: () => void }) {
  const id = `config-${config.path}`;
  const used = config.state === "used";
  // A slot of its own, so who uses each row stays in one column whether it is replaced or not
  const replaced = (
    <span className="hidden w-[4.5rem] shrink-0 justify-end sm:flex">
      {config.replaced_by.length > 0 && (
        <Hint hint={`Policy ${config.replaced_by.join(", ")} replaces it with another config.`} className={cn(TAG, "bg-muted text-muted-foreground")} testId={`${id}-replaced`}>
          replaced
        </Hint>
      )}
    </span>
  );
  const actions = (
    <>
      {replaced}
      <Changed config={config} />
      <span className="flex size-8 shrink-0 items-center justify-center pointer-coarse:size-10">
        {canDelete(config) && (
          <IconAction label={`Delete ${shownName(config)}`} onClick={onDelete} testId={`${id}-delete`} danger>
            <Trash2 className="size-3.5" aria-hidden />
          </IconAction>
        )}
      </span>
    </>
  );
  if (!used) {
    return (
      <li className="flex items-center gap-3 px-4 py-2.5" data-testid={id} data-state={config.state}>
        <span aria-hidden className="size-4 shrink-0" />
        <Name config={config} />
        <State config={config} />
        {actions}
      </li>
    );
  }
  return (
    <li data-testid={id} data-state={config.state}>
      <Collapsible>
        <div className="flex items-center gap-3 px-4 py-2.5">
          <CollapsibleTrigger className="group flex min-w-0 flex-1 items-center gap-3 rounded-md text-left" data-testid={`${id}-open`}>
            <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground/60 transition-transform duration-150 ease-out group-data-[panel-open]:rotate-90 motion-reduce:transition-none" />
            <Name config={config} />
            <State config={config} />
          </CollapsibleTrigger>
          {actions}
        </div>
        <CollapsiblePanel>
          <UsedBy config={config} />
        </CollapsiblePanel>
      </Collapsible>
    </li>
  );
}
