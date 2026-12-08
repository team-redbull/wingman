"use client";

import { AlertTriangle, ArrowRight, FileText } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, EmptyStateLink } from "@/components/common/empty-state";
import { ProblemList } from "@/components/common/problem-list";
import { plural } from "@/lib/utils";
import type { SpecEntry } from "@/types";

/** A flavor whose file does not parse: listed, never chosen. */
function BrokenSpecCard({ spec }: { spec: SpecEntry }) {
  return (
    <div
      data-testid={`spec-card-${spec.metadata.name}`}
      aria-disabled="true"
      className="w-full bg-card rounded-xl border border-dashed p-5 opacity-80"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold break-all">{spec.metadata.name}</h3>
          <p className="text-xs text-status-warning-fg mt-1 flex items-start gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-px" />
            <span className="break-words">This spec file does not parse, so it cannot be used: {spec.load_error}</span>
          </p>
          {spec.load_problems && spec.load_problems.length > 0 && (
            <ul className="mt-1.5 ml-5 list-disc text-xs text-muted-foreground space-y-0.5">
              {spec.load_problems.map((p, i) => <li key={i} className="break-words">{p}</li>)}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function SpecCard({ spec, onSelect }: { spec: SpecEntry; onSelect: (spec: SpecEntry) => void }) {
  return (
    <button
      data-testid={`spec-card-${spec.metadata.name}`}
      onClick={() => onSelect(spec)}
      className="w-full text-left bg-card rounded-xl border shadow-sm hover:border-primary/50 hover:shadow-md transition-all p-5 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold group-hover:text-primary transition-colors break-all">
            {spec.metadata.name}
          </h3>
          {spec.metadata.description && (
            <p className="text-sm text-muted-foreground mt-0.5 line-clamp-2">{spec.metadata.description}</p>
          )}
          <p className="text-xs text-muted-foreground mt-1.5">
            {plural(spec.spec.day2.addons.length, "addon")}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="rounded-full px-2 py-0.5 text-xs bg-primary/8 text-primary font-medium max-w-32 truncate">
            {spec.metadata.version}
          </span>
          <ArrowRight className="h-4 w-4 text-muted-foreground group-hover:text-primary transition-colors" />
        </div>
      </div>
    </button>
  );
}

/** Step 1: the flavors to create a cluster from. */
export function SpecStep({ specs, loading, error, onSelect }: {
  specs: SpecEntry[] | undefined; loading: boolean; error: unknown; onSelect: (spec: SpecEntry) => void;
}) {
  return (
    <div className="space-y-3">
      {loading ? (
        Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-24 rounded-xl" />)
      ) : error ? (
        <ProblemList error={error} title="The flavors could not be loaded" />
      ) : specs?.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No flavors yet"
          description="A cluster is created from a cluster spec. Create one first."
          action={<EmptyStateLink href="/specs/new">New spec</EmptyStateLink>}
          bordered
          data-testid="specs-empty"
        />
      ) : (
        specs?.map((spec) =>
          spec.load_error
            ? <BrokenSpecCard key={spec.metadata.name} spec={spec} />
            : <SpecCard key={spec.metadata.name} spec={spec} onSelect={onSelect} />
        )
      )}
    </div>
  );
}
