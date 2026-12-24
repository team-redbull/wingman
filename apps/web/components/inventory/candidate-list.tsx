"use client";

import { useMemo, useState, type MouseEvent } from "react";
import { Info, Lock, Wrench } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Hint } from "@/components/common/hint";
import { ProblemList } from "@/components/common/problem-list";
import {
  NO_CANDIDATE_FILTER, candidateFacets, filterCandidates, isFiltering, type CandidateFilter,
} from "@/lib/inventory/candidate-filter";
import { hardwareLabel, noZoneNote, unnamedReason } from "@/lib/inventory/pools";
import { toggled } from "@/lib/inventory/start";
import { groupCandidates, hiddenAt, installable, listedAt, pickable, type GroupInfo } from "@/lib/inventory/waiver";
import { cn } from "@/lib/utils";
import type { Candidate, Candidates, MaxHealth } from "@/types";
import { CandidateFilterBar, PickShown } from "./candidate-filters";

const HEALTH_TONE: Record<string, string> = {
  HEALTHY: "bg-status-ready",
  WARNING: "bg-status-warning",
  MAJOR: "bg-status-warning",
  CRITICAL: "bg-status-error",
};

function Why({ candidate }: { candidate: Candidate }) {
  if (!candidate.why_not) return null;
  const Icon = candidate.lock ? Lock : Wrench;
  return (
    <Hint hint={candidate.why_not} label={`Not offered: ${candidate.why_not}`} testId="candidate-why-not">
      <Icon aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
    </Hint>
  );
}

/** The name, its pool's shared prefix muted and cut first, so the part that differs stays whole. */
function ServerName({ candidate, prefix }: { candidate: Candidate; prefix: string | null }) {
  const { name } = candidate;
  const shared = prefix && name.startsWith(prefix) ? prefix : "";
  return (
    <span className="flex min-w-0 flex-1 font-mono" title={name}>
      {shared && <span className="truncate text-muted-foreground">{shared}</span>}
      <span className="shrink-0">{name.slice(shared.length)}</span>
    </span>
  );
}

/** Why a server needs a fix, from server-scan's row; "fix first" when no level installs it. */
function Problems({ candidate }: { candidate: Candidate }) {
  if (!candidate.offered || candidate.ready || candidate.health_problems.length === 0) return null;
  const problems = candidate.health_problems.join(" · ");
  if (candidate.max_health !== null) {
    return (
      <span className="shrink-0 text-status-warning-fg" data-testid="candidate-problems">
        {problems}
      </span>
    );
  }
  const why = "No max_health accepts it: it needs its fix before it can be installed.";
  return (
    <Hint hint={why} label={`${problems}. ${why}`} testId="candidate-no-tier">
      <span className="shrink-0 text-status-warning-fg" data-testid="candidate-problems">
        {problems} · fix first
      </span>
    </Hint>
  );
}

/** What Max health keeps off the picker's list, said so a missing server is no mystery. */
function HiddenByHealth({ found, maxHealth }: { found: Candidates; maxHealth: MaxHealth }) {
  const { worse, fixFirst } = hiddenAt(found.candidates, maxHealth);
  if (worse === 0 && fixFirst === 0) return null;
  const parts = [
    ...(worse > 0 ? [`${worse} worse than ${maxHealth} ${worse === 1 ? "is" : "are"} hidden: raise Max health to list ${worse === 1 ? "it" : "them"}`] : []),
    ...(fixFirst > 0 ? [`${fixFirst} ${fixFirst === 1 ? "needs its" : "need their"} fix before any level installs ${fixFirst === 1 ? "it" : "them"}`] : []),
  ];
  return (
    <p className="flex items-start gap-1 px-1 text-xs text-muted-foreground" data-testid="candidates-hidden-by-health">
      <Info aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>{parts.join(" · ")}.</span>
    </p>
  );
}

function GroupHeading({ group, count }: { group: GroupInfo; count: number }) {
  return (
    <div
      className="sticky top-0 z-10 flex items-center gap-1 border-b bg-muted px-2.5 py-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
      data-testid="candidate-group"
      data-group={group.group}
    >
      <span>
        {group.label} <span className="tabular-nums">· {count}</span>
      </span>
      <Hint hint={group.hint} label={`About ${group.label}`}>
        <Info aria-hidden className="h-3 w-3" />
      </Hint>
    </div>
  );
}

function CandidateRow({
  candidate: c,
  prefix,
  selected,
  onToggle,
  maxHealth,
}: {
  candidate: Candidate;
  prefix: string | null;
  selected?: string[];
  onToggle?: (name: string) => void;
  /** The Max health chosen, in a picker. */
  maxHealth?: MaxHealth;
}) {
  const picked = selected?.includes(c.name) ?? false;
  const can = maxHealth === undefined ? installable(c) : pickable(c, maxHealth);
  const picker = selected !== undefined && onToggle !== undefined;
  // In a picker the whole row picks, not only its box: a hint inside keeps its own click
  const toggleRow = picker && can ? onToggle : undefined;
  const onRowClick = toggleRow
    ? (event: MouseEvent<HTMLLIElement>) => {
        if ((event.target as HTMLElement).closest("button, a")) return;
        toggleRow(c.name);
      }
    : undefined;
  return (
    <li
      data-testid="candidate"
      data-server={c.name}
      data-offered={c.offered}
      data-ready={c.ready}
      data-pickable={can}
      data-picked={picker ? picked : undefined}
      onClick={onRowClick}
      className={cn(
        "flex items-center gap-2.5 px-2.5 py-1.5 text-xs",
        !can && "text-muted-foreground",
        onRowClick && "cursor-pointer select-none transition-colors hover:bg-muted/50",
        picker && picked && "bg-primary/5"
      )}
    >
      {selected && onToggle && (
        <Checkbox checked={picked} disabled={!can} onCheckedChange={() => onToggle(c.name)} aria-label={`Install ${c.name}`} />
      )}
      <span
        role="img"
        aria-label={`health ${c.health}`}
        className={cn("h-1.5 w-1.5 shrink-0 rounded-full", HEALTH_TONE[c.health] ?? "bg-muted-foreground/50")}
        title={c.health}
      />
      <ServerName candidate={c} prefix={prefix} />
      <span className="hidden shrink-0 sm:inline">{hardwareLabel(c)}</span>
      <Problems candidate={c} />
      <Why candidate={c} />
    </li>
  );
}

/** The free servers named for a zoned pool that server-scan has no zone for: not listed, never drawn. */
function NoZone({ found }: { found: Candidates }) {
  const note = noZoneNote(found);
  if (note === null) return null;
  return (
    <p className="flex items-start gap-1 px-1 py-1 text-xs text-muted-foreground" data-testid="candidates-no-zone">
      <Info aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>{note}</span>
    </p>
  );
}

/** Why the list is every free server: the pool's agentLabels name none, or were not read. */
function Unfiltered({ found }: { found: Candidates }) {
  const why = unnamedReason(found);
  if (why === null) return null;
  return (
    <p className="flex items-start gap-1 px-1 py-1 text-xs text-muted-foreground" data-testid="candidates-unfiltered">
      <Info aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>Every free server in server-scan, not filtered by name. {why}</span>
    </p>
  );
}

/**
 * A pool's servers in no MCE, as server-scan reports them, in three groups:
 * ready (a pool draw could pick them), needing a fix (with why) and not
 * offered (locked, in maintenance, contested; with why). They are the free
 * servers its pool draw takes (its InfraEnv's agentLabels name them, in its
 * zone when it has one; those with no zone are counted in one line), or every
 * free server, said so, when those name none. With `selected`, a picker: a server that is not
 * offered is listed with why and cannot be picked; the others are listed only
 * within the dialog's Max health (`maxHealth`: a server worse than it, or one
 * no level installs, is hidden and counted under the list); filters narrow a
 * long list, its shown servers picked at once (ADR-0057's 2026-11-25 and
 * 2026-12-05 amendments).
 */
export function CandidateList({
  found,
  isLoading,
  error,
  selected,
  onSelected,
  maxHealth = "HEALTHY",
}: {
  found: Candidates | undefined;
  isLoading: boolean;
  error: unknown;
  selected?: string[];
  onSelected?: (names: string[]) => void;
  /** The Max health a picker checks servers at. */
  maxHealth?: MaxHealth;
}) {
  if (isLoading) return <Skeleton className="h-16 w-full" />;
  if (error) return <ProblemList error={error} title="The pool's servers could not be read" />;
  if (!found || found.candidates.length === 0) {
    const named = !found?.server_prefix ? "is in no MCE" : found.zone ? `is named for this pool in ${found.zone}` : "is named for this pool";
    return (
      <div className="grid gap-1">
        <p className="px-1 py-2 text-xs text-muted-foreground">No free server in server-scan {named}.</p>
        {found && <NoZone found={found} />}
      </div>
    );
  }
  return (
    <div className="grid gap-1">
      <Unfiltered found={found} />
      <NoZone found={found} />
      {selected && onSelected ? (
        <CandidatePicker found={found} selected={selected} onSelected={onSelected} maxHealth={maxHealth} />
      ) : (
        <CandidateGroups found={found} candidates={found.candidates} />
      )}
    </div>
  );
}

/** The list as a picker: its filters, the servers they keep, and picking the shown ones. */
function CandidatePicker({
  found,
  selected,
  onSelected,
  maxHealth,
}: {
  found: Candidates;
  selected: string[];
  onSelected: (names: string[]) => void;
  maxHealth: MaxHealth;
}) {
  const [filter, setFilter] = useState<CandidateFilter>(NO_CANDIDATE_FILTER);
  // Max health filters first: what it hides is in no count, no facet and no "Pick the n shown"
  const listed = useMemo(() => found.candidates.filter((c) => listedAt(c, maxHealth)), [found.candidates, maxHealth]);
  const facets = useMemo(() => candidateFacets(listed), [listed]);
  const shown = filterCandidates(listed, filter, selected);
  const filtering = isFiltering(filter);
  return (
    <div className="grid gap-2">
      <CandidateFilterBar
        facets={facets}
        filter={filter}
        onChange={setFilter}
        shown={shown.length}
        total={listed.length}
        filtering={filtering}
      />
      {shown.length === 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-3 py-4 text-xs text-muted-foreground" data-testid="candidates-none-shown">
          No server matches the filters.
          <button type="button" className="font-medium text-foreground underline underline-offset-4" onClick={() => setFilter(NO_CANDIDATE_FILTER)}>
            Clear the filters
          </button>
        </div>
      ) : (
        <CandidateGroups
          found={found}
          candidates={shown}
          selected={selected}
          onToggle={(name) => onSelected(toggled(selected, name))}
          maxHealth={maxHealth}
        />
      )}
      <HiddenByHealth found={found} maxHealth={maxHealth} />
      <PickShown chosen={selected} shown={shown} maxHealth={maxHealth} onSelected={onSelected} />
    </div>
  );
}

function CandidateGroups({
  found,
  candidates,
  selected,
  onToggle,
  maxHealth,
}: {
  found: Candidates;
  /** The servers to list: all of them, or those a picker's filters keep. */
  candidates: Candidate[];
  selected?: string[];
  onToggle?: (name: string) => void;
  maxHealth?: MaxHealth;
}) {
  return (
    <div
      className={cn("overflow-auto rounded-lg border", selected ? "max-h-[min(26rem,45vh)]" : "max-h-64")}
      role="group"
      aria-label="Servers in no MCE"
    >
      {groupCandidates(candidates).map(({ group, candidates: members }) => (
        <section key={group.group} aria-label={group.label}>
          <GroupHeading group={group} count={members.length} />
          <ul className="divide-y divide-border/60">
            {members.map((c) => (
              <CandidateRow key={c.id} candidate={c} prefix={found.server_prefix} selected={selected} onToggle={onToggle} maxHealth={maxHealth} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
