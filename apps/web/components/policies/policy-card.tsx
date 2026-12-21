"use client";

import Link from "next/link";
import { AlertTriangle, ChevronRight, Pencil, Repeat2, Ruler, Trash2 } from "lucide-react";
import { Hint } from "@/components/common/hint";
import { IconAction } from "@/components/common/icon-action";
import { PRESS } from "@/components/clusters/edit-nodepools/styles";
import { FrozenHint } from "@/components/freezes/frozen-hint";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@/components/ui/collapsible";
import { clusterHref } from "@/lib/clusters";
import type { WriteBlock } from "@/lib/freezes";
import { inventoryHref } from "@/lib/inventory/view";
import { isNetworkSwap, measureOf, sourceOf, statusOf, targetOf, type Tone } from "@/lib/policies";
import { cn } from "@/lib/utils";
import type { PolicyStatus } from "@/types";

const TONES: Record<Tone, string> = {
  quiet: "bg-muted text-muted-foreground",
  warning: "bg-status-warning/12 text-status-warning-fg",
  unknown: "border border-dashed text-muted-foreground",
  done: "bg-status-ready/12 text-status-ready-fg",
};

const LINK = "font-mono text-[12px] text-foreground hover:text-primary hover:underline underline-offset-2";

/** The rule in a few words: `Cluster nodes ≤ 40`, `a → b`. */
function Rule({ status }: { status: PolicyStatus }) {
  const doc = status.policy;
  if (!doc) return <span className="text-status-warning-fg">{status.load_error}</span>;
  const limit = doc.spec.limit;
  if (limit) return <span>{measureOf(limit.measure).label} ≤ <span className="tabular-nums">{limit.max}</span></span>;
  return (
    <span className="font-mono text-[12px]">
      {sourceOf(doc)} <span className="font-sans text-muted-foreground">→</span> {targetOf(doc)}
    </span>
  );
}

/** What it finds, linked: who is over, or who still lists `from`, and the flavors that do. */
function Found({ status }: { status: PolicyStatus }) {
  const doc = status.policy;
  if (!doc) {
    return <ul className="grid gap-0.5 text-xs text-status-warning-fg">{status.load_problems.map((p) => <li key={p}>{p}</li>)}</ul>;
  }
  if (doc.spec.limit) {
    const unit = measureOf(doc.spec.limit.measure);
    if (status.unmeasured) return <p className="text-xs text-muted-foreground">{status.unmeasured}</p>;
    if (status.over.length === 0) return <p className="text-xs text-muted-foreground">All {status.measured} within it.</p>;
    return (
      <ul className="grid gap-1 sm:grid-cols-2" data-testid={`policy-${status.name}-over`}>
        {status.over.map((c) => (
          <li key={`${c.site}/${c.name}`} className="flex items-baseline justify-between gap-3 rounded-md px-2 py-1 hover:bg-muted/50">
            <Link href={unit.subject === "MCE" ? inventoryHref(c.name) : clusterHref(c)} className={cn(LINK, "min-w-0 truncate")}>{c.name}</Link>
            <span className="shrink-0 text-xs tabular-nums text-status-warning-fg">{c.count} / {doc.spec.limit?.max}</span>
          </li>
        ))}
      </ul>
    );
  }
  const retirement = status.retirement;
  return (
    <div className="grid gap-2">
      {retirement?.done && (
        <p className="text-xs text-muted-foreground" data-testid={`policy-${status.name}-retires`}>
          Nothing uses {sourceOf(doc)} any more. Retire deletes{" "}
          {retirement.files.map((f) => <span key={f} className="font-mono text-[12px] text-foreground">{f}</span>)}
          {retirement.files.length > 0 ? " and " : " "}this policy by one merge request.
        </p>
      )}
      {status.on_from.length > 0 && (
        <ul className="grid gap-1 sm:grid-cols-2" data-testid={`policy-${status.name}-clusters`}>
          {status.on_from.map((c) => (
            <li key={`${c.site}/${c.cluster}`} className="flex items-baseline justify-between gap-3 rounded-md px-2 py-1 hover:bg-muted/50">
              <Link href={clusterHref({ name: c.cluster, site: c.site, mce: c.mce })} className={cn(LINK, "min-w-0 truncate")}>{c.cluster}</Link>
              <Hint hint={c.nodepools.join(", ")} label={`${c.cluster}: its NodePools`} className="shrink-0 text-xs text-muted-foreground">
                {c.flavor ? `via ${c.flavor}` : `${c.nodepools.length} NodePool${c.nodepools.length === 1 ? "" : "s"}`}
              </Hint>
            </li>
          ))}
        </ul>
      )}
      {status.flavors.length > 0 && (
        <p className="text-xs text-muted-foreground" data-testid={`policy-${status.name}-flavors`}>
          Flavors that list it ·{" "}
          {status.flavors.map((f, i) => (
            <span key={f}>{i > 0 && ", "}<Link href={`/specs/${encodeURIComponent(f)}`} className={LINK}>{f}</Link></span>
          ))}
        </p>
      )}
      {isNetworkSwap(doc) && status.on_from.length > 0 && (
        <p className="flex items-start gap-1.5 text-xs text-status-warning-fg">
          <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
          Apply on one cluster per hardware type first: a template that does not fit the NICs leaves nodes without network.
        </p>
      )}
    </div>
  );
}

/** A policy's Retire, Edit and Remove; `held`: shown but inert, another network's (ADR-0081). */
function PolicyActions({ status, onEdit, onRemove, onRetire, held }: {
  status: PolicyStatus;
  onEdit: () => void;
  onRemove: () => void;
  onRetire: () => void;
  held: boolean;
}) {
  return (
    <div className={cn("flex shrink-0 items-center", held && "opacity-50")} inert={held}>
      {status.retirement?.done && (
        <Button variant="outline" size="sm" className={cn("mr-1 h-7", PRESS)} onClick={onRetire} data-testid={`policy-${status.name}-retire`}>
          Retire
        </Button>
      )}
      {status.policy && (
        <IconAction label={`Edit ${status.name}`} onClick={onEdit} testId={`policy-${status.name}-edit`}>
          <Pencil className="size-3.5" aria-hidden />
        </IconAction>
      )}
      <IconAction label={`Remove ${status.name}`} onClick={onRemove} testId={`policy-${status.name}-remove`} danger>
        <Trash2 className="size-3.5" aria-hidden />
      </IconAction>
    </div>
  );
}

/**
 * One policy (ADR-0076): its name and rule, what it finds today as one short
 * status, and, opened, who that is, linked. Edit and Remove open merge
 * requests; their names are in their tooltips. A replacement nothing uses
 * the `from` of any more is done, and Retire deletes it with its old config
 * (ADR-0077).
 */
export function PolicyCard({ status, onEdit, onRemove, onRetire, held = null }: {
  status: PolicyStatus;
  onEdit: () => void;
  onRemove: () => void;
  /** A done replacement's Retire (ADR-0077). */
  onRetire: () => void;
  /** Another network's policy, shown read-only (ADR-0081): its actions are held, with why. */
  held?: WriteBlock | null;
}) {
  const shown = statusOf(status);
  const doc = status.policy;
  const deadline = doc?.spec.replace?.deadline;
  const Icon = status.kind === "replace" ? Repeat2 : Ruler;
  return (
    <li className="rounded-xl border bg-card shadow-sm" data-testid={`policy-${status.name}`}>
      <Collapsible>
        <div className="flex items-center gap-3 px-4 py-3">
          <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <CollapsibleTrigger className="group flex min-w-0 flex-1 items-center gap-3 rounded-md text-left" data-testid={`policy-${status.name}-open`}>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className="font-mono text-[13px] font-medium">{status.name}</span>
                {doc?.metadata.description && (
                  <span className="hidden min-w-0 truncate text-xs text-muted-foreground sm:inline">{doc.metadata.description}</span>
                )}
              </span>
              <span className="mt-0.5 block text-xs text-muted-foreground"><Rule status={status} /></span>
            </span>
            {deadline && (
              <span
                className={cn("hidden shrink-0 text-xs tabular-nums sm:inline", status.overdue ? "text-status-warning-fg" : "text-muted-foreground")}
                data-testid={`policy-${status.name}-deadline`}
              >
                {status.overdue ? "overdue" : `by ${deadline}`}
              </span>
            )}
            <span className={cn("max-w-48 shrink-0 truncate rounded-full px-2 py-0.5 text-[11px] font-medium", TONES[shown.tone])} data-testid={`policy-${status.name}-status`}>
              {shown.text}
            </span>
            <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground/60 transition-transform duration-150 group-data-[panel-open]:rotate-90 motion-reduce:transition-none" />
          </CollapsibleTrigger>
          <FrozenHint freeze={held} testId={`policy-${status.name}-held`}>
            <PolicyActions status={status} onEdit={onEdit} onRemove={onRemove} onRetire={onRetire} held={held !== null} />
          </FrozenHint>
        </div>
        <CollapsiblePanel>
          <div className="border-t px-4 py-3 pl-11">
            <Found status={status} />
            {status.problems.length > 0 && (
              <ul className="mt-2 grid gap-0.5 text-xs text-status-warning-fg">{status.problems.map((p) => <li key={p}>{p}</li>)}</ul>
            )}
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </li>
  );
}
