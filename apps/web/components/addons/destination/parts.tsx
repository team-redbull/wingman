"use client";

import Link from "next/link";
import { Users } from "lucide-react";
import { chartsHref } from "@/lib/day2";
import { Skeleton } from "@/components/ui/skeleton";
import { ReadOnlyNote } from "@/components/addons/team-access";

/** `count` is left out when it is unknown (its read failed). */
export function SectionHeading({ title, count, children }: { title: string; count?: number; children?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between border-b pb-1">
      <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider">
        {title}
        {count !== undefined && (
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold tabular-nums text-muted-foreground">{count}</span>
        )}
      </h2>
      {children}
    </div>
  );
}

/** The installed section while the charts load: its heading, the Argo note and a team of cards. */
export function ChartsSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" data-testid="charts-loading">
      <div className="flex items-center gap-2 border-b pb-1.5">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-5 w-7 rounded-full" />
      </div>
      <Skeleton className="h-3.5 w-3/4" />
      {Array.from({ length: 2 }).map((_, i) => (
        <div key={i} className="space-y-2">
          <div className="flex items-center gap-2">
            <Skeleton className="h-3.5 w-3.5 rounded-full" />
            <Skeleton className="h-3.5 w-28" />
          </div>
          <div className="space-y-2 pl-5">
            {Array.from({ length: 2 - i }).map((_, j) => (
              <Skeleton key={j} className="h-14 rounded-xl" />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function TeamHeading({ team, count, readOnlyReason }: { team: string; count: number; readOnlyReason?: string | null }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <Users className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{team}</span>
        <span className="text-xs tabular-nums text-muted-foreground">({count})</span>
      </div>
      {/* The team has not given Wingman write access (ADR-0043): its charts here are read-only. */}
      {readOnlyReason && <ReadOnlyNote reason={readOnlyReason} className="ml-5" />}
    </div>
  );
}

/** A bare name that several destinations share: pick one by id (ADR-0020). */
export function CandidatePicker({ name, candidates }: { name: string; candidates: string[] }) {
  return (
    <div className="space-y-3 rounded-xl border bg-card p-5">
      <p className="text-sm">
        <strong>{name}</strong> names {candidates.length} destinations. Pick the one you mean:
      </p>
      <ul className="space-y-1.5">
        {candidates.map((id) => (
          <li key={id}>
            <Link
              href={chartsHref(id)}
              className="block break-all rounded-lg border px-3 py-2 font-mono text-xs transition-colors hover:border-primary/50 hover:bg-primary/5"
            >
              {id}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
