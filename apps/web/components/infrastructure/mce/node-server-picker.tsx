"use client";

import { useId, useState } from "react";
import { Search } from "lucide-react";
import { ProblemList } from "@/components/common/problem-list";
import { HealthDot } from "@/components/inventory/health-dot";
import { Skeleton } from "@/components/ui/skeleton";
import { serverNote, shownServers } from "@/lib/add-node";
import { hardwareLabel } from "@/lib/inventory/pools";
import { cn } from "@/lib/utils";
import type { NodeCandidate, NodeCandidates } from "@/types";

/** One server: the row picks it. One not offered says why under its name and cannot be picked; one whose site is unknown says so. */
function ServerRow({ server, note, group, picked, onPick, disabled }: {
  server: NodeCandidate; note: string | null; group: string; picked: boolean; onPick: () => void; disabled: boolean;
}) {
  const offered = server.reason === null;
  return (
    <li data-testid="node-server" data-server={server.name} data-offered={offered}>
      <label
        className={cn(
          "flex items-center gap-2.5 px-3 py-2 text-xs has-focus-visible:bg-muted/60",
          offered && !disabled ? "cursor-pointer transition-colors hover:bg-muted/50" : "cursor-not-allowed text-muted-foreground",
          picked && "bg-primary/5"
        )}
      >
        <input
          type="radio" name={group} value={server.name} checked={picked} disabled={!offered || disabled} onChange={onPick}
          aria-label={server.name} aria-describedby={note ? `${group}-${server.name}` : undefined}
          className="size-3.5 shrink-0 accent-primary outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50"
        />
        <HealthDot health={server.health} />
        <span className="min-w-0 flex-1">
          <span className="block font-mono [overflow-wrap:anywhere]">{server.name}</span>
          {note && (
            <span
              id={`${group}-${server.name}`} data-testid="node-server-reason"
              className={cn("mt-0.5 block text-[11px] text-pretty", offered && "text-status-warning-fg")}
            >
              {note}
            </span>
          )}
        </span>
        <span className="hidden shrink-0 text-muted-foreground sm:inline">{hardwareLabel(server)}</span>
      </label>
    </li>
  );
}

/**
 * The free servers a node can be made of, one picked: found by the words of
 * their name or hardware, as the InfraEnv search finds. Enter in the search
 * picks the first one offered, and never sends the form.
 */
export function NodeServerPicker({ candidates, isLoading, error, picked, onPick, disabled }: {
  candidates: NodeCandidates | undefined;
  isLoading: boolean;
  error: unknown;
  picked: string | null;
  onPick: (name: string) => void;
  disabled: boolean;
}) {
  const group = useId();
  const [query, setQuery] = useState("");
  if (isLoading) return <Skeleton className="h-32 w-full rounded-lg" />;
  if (error && !candidates) return <ProblemList error={error} title="The free servers could not be read" />;
  const servers = candidates?.servers ?? [];
  if (!candidates || servers.length === 0) {
    return <p className="rounded-lg border border-dashed px-3 py-4 text-xs text-muted-foreground" data-testid="node-servers-none">No free server in server-scan at its site.</p>;
  }
  const shown = shownServers(servers, query);
  const first = shown.find((s) => s.reason === null);
  const offered = servers.filter((s) => s.reason === null).length;
  return (
    <fieldset className="min-w-0 overflow-hidden rounded-lg border">
      <legend className="sr-only">Server</legend>
      <div className="flex items-center gap-2 border-b px-3">
        <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <input
          type="search" value={query} onChange={(e) => setQuery(e.target.value)} disabled={disabled}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            if (query.trim() && first) onPick(first.name);
          }}
          placeholder="Find a server…" aria-label="Find a server"
          className="h-9 w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
        />
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums" data-testid="node-servers-count">
          {offered} of {servers.length} can be added
        </span>
      </div>
      {shown.length === 0 ? (
        <p className="px-3 py-6 text-center text-xs text-muted-foreground" data-testid="node-servers-no-match">No server matches.</p>
      ) : (
        <ul className="max-h-[min(18rem,36vh)] divide-y divide-border/60 overflow-y-auto overscroll-contain">
          {shown.map((server) => (
            <ServerRow
              key={server.name} server={server} note={serverNote(server, candidates.site)} group={group}
              picked={server.name === picked} onPick={() => onPick(server.name)} disabled={disabled}
            />
          ))}
        </ul>
      )}
    </fieldset>
  );
}
