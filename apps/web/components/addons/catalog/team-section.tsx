"use client";

import { useState } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { newAddonHref } from "@/lib/day2";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { FleetDefaultsList } from "@/components/addons/fleet-defaults";
import { IntentLink } from "@/components/common/intent-link";
import { useAddonAccess } from "@/components/addons/page-header";
import { ReadOnlyBadge } from "@/components/addons/team-access";
import type { AuthoringChange, CatalogEntry, FleetDefault } from "@/types/day2";
import { ChartCard } from "./chart-card";
import type { TeamWrites } from "./model";

/** An admin's New add-on: off, with the reason, while the team is read-only. */
function NewAddonButton({ team, writes }: { team: string; writes: TeamWrites }) {
  if (!writes.isAdmin) return null;
  const className = cn(buttonVariants({ size: "sm" }), "ml-auto h-7 gap-1.5");
  const label = (
    <>
      <Plus className="h-3.5 w-3.5" aria-hidden />
      New add-on
    </>
  );
  return writes.readOnlyReason ? (
    <button type="button" disabled title={writes.readOnlyReason} className={className}>{label}</button>
  ) : (
    <IntentLink href={newAddonHref(team)} className={className} aria-label={`New add-on in ${team}`}>{label}</IntentLink>
  );
}

export interface TeamSectionProps {
  team: string;
  entries: CatalogEntry[];
  fleetDefaults: FleetDefault[];
  /** Wingman has no write access to the team's repo (ADR-0043). */
  readOnly: boolean;
  onOpened: (change: AuthoringChange) => void;
}

/** A team's charts and fleet defaults, under a heading that folds them. */
export function TeamSection({ team, entries, fleetDefaults, readOnly, onOpened }: TeamSectionProps) {
  const [expanded, setExpanded] = useState(true);
  const access = useAddonAccess(team);
  const writes: TeamWrites = { isAdmin: access.isAdmin, readOnlyReason: access.readOnlyReason, onOpened };
  return (
    <section className="space-y-3" aria-label={`Team ${team}`} data-testid={`team-${team}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <button type="button" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded} className="group flex items-center gap-2 text-left">
          <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform duration-150", !expanded && "-rotate-90")} />
          <span className="text-sm font-semibold transition-colors group-hover:text-primary">{team}</span>
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">{entries.length}</span>
        </button>
        {readOnly && <ReadOnlyBadge />}
        <NewAddonButton team={team} writes={writes} />
      </div>
      {expanded && (
        <div className="space-y-4 pl-6">
          {entries.length > 0 ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {entries.map((entry) => (
                <ChartCard key={`${entry.team}/${entry.name}`} entry={entry} writes={writes} />
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              No add-on in <code>operators/</code> yet{writes.isAdmin ? ": add one with New add-on." : "."}
            </p>
          )}
          <FleetDefaultsList team={team} items={fleetDefaults} />
        </div>
      )}
    </section>
  );
}
