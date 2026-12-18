"use client";

import { useMemo, type ReactNode } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowUpRight, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fileNames, followsRule, nameProblem, removedPools, withName, type FileName } from "@/lib/nodepool-names";
import { cn } from "@/lib/utils";
import { ownZone, withZoneLabel, zoneLabelProblem, ZONE_LABEL } from "@/lib/zone-labels";
import { PRESS } from "./styles";

/** Why an added NodePool's name is not one day1 takes (ADR-0071); `null` when it is. */
function namedProblem(pool: FileName, twice: boolean): string | null {
  if (pool.infraEnv === null) return null; // draws from no node type: the file names it
  if (pool.name === null) return `A new NodePool is named ${pool.infraEnv} or ${pool.infraEnv}-<suffix>: name it`;
  if (!followsRule(pool.name, pool.infraEnv)) return `“${pool.name}” is not ${pool.infraEnv} or ${pool.infraEnv}-<suffix>`;
  return nameProblem(pool.name) ?? (twice ? "Another NodePool has this name: give it another suffix" : null);
}

function Line({ tone, testId, children, action }: { tone: "alert" | "status"; testId: string; children: ReactNode; action?: ReactNode }) {
  const Icon = tone === "alert" ? AlertTriangle : Info;
  return (
    <li className="flex flex-wrap items-center gap-x-2 gap-y-1" data-testid={testId}>
      <Icon className={cn("size-3.5 shrink-0", tone === "alert" ? "text-status-warning-fg" : "text-muted-foreground")} aria-hidden />
      <span role={tone} className={cn("min-w-0 break-words", tone === "alert" ? "text-status-warning-fg" : "text-muted-foreground")}>
        {children}
      </span>
      {action}
    </li>
  );
}

const Fix = ({ onClick, testId, children }: { onClick: () => void; testId: string; children: ReactNode }) => (
  <Button type="button" variant="outline" size="xs" className={PRESS} onClick={onClick} data-testid={testId}>
    {children}
  </Button>
);

/** An added NodePool's problems, each with its fix: its name (ADR-0071), its zone label (ADR-0072). */
function AddedLines({ pool, twice, onName, onZone }: { pool: FileName; twice: boolean; onName: (name: string) => void; onZone: (zone: string) => void }) {
  const testId = `edit-nodepool-name-${pool.index}`;
  const shown = <span className="font-mono">{pool.rendered ?? pool.infraEnv}</span>;
  const named = namedProblem(pool, twice);
  const infraEnv = pool.infraEnv;
  const zone = ownZone(infraEnv);
  const labelled = zoneLabelProblem(infraEnv, pool.labelledZone);
  return (
    <>
      {named && (
        <Line
          tone="alert"
          testId={testId}
          action={pool.name === null && infraEnv && (
            <Fix onClick={() => onName(infraEnv)} testId={`${testId}-write`}>Name it {infraEnv}</Fix>
          )}
        >
          <span data-testid={`${testId}-problem`}>{named}</span>
        </Line>
      )}
      {zone && labelled && (
        <Line
          tone="alert"
          testId={`${testId}-zone`}
          action={
            <Fix onClick={() => onZone(zone)} testId={`${testId}-zone-write`}>
              {pool.labelledZone === null ? "Add its zone label" : `Set its zone label to ${zone}`}
            </Fix>
          }
        >
          {shown}: <span data-testid={`${testId}-zone-problem`}>{labelled}</span>
        </Line>
      )}
    </>
  );
}

/**
 * What the edit must still fix or will do, under the view switch in both
 * views, one line each, empty when all is well: a NodePool added by hand
 * that day1 would refuse (its name, ADR-0071; its zone label, ADR-0072), each
 * with its one-click fix; a NodePool removed (merging deletes it when empty;
 * day1 refuses one with replicas, ADR-0075 point 6, and Scale on the Nodes
 * tab takes it to 0); and a change the text's layout did not allow.
 */
export function EditChecks({ text, base, clusterName, nodesHref, onChange, refused, refuse }: {
  text: string;
  base: string;
  clusterName: string;
  /** The cluster page's Nodes tab, where Scale sizes a NodePool. */
  nodesHref: string;
  onChange: (text: string) => void;
  refused: string | null;
  refuse: (what: string | null) => void;
}) {
  const names = useMemo(() => fileNames(text, base, clusterName), [text, base, clusterName]);
  const removed = useMemo(() => removedPools(text, base, clusterName), [text, base, clusterName]);
  const counts = new Map<string, number>();
  for (const n of names ?? []) if (n.rendered) counts.set(n.rendered, (counts.get(n.rendered) ?? 0) + 1);
  const twice = (pool: FileName) => (counts.get(pool.rendered ?? "") ?? 0) > 1;
  // A NodePool the edit added with a name and zone label day1 takes (as the Nodepools view writes them) needs no line
  const added = (names ?? []).filter((n) => !n.existing && (namedProblem(n, twice(n)) !== null || zoneLabelProblem(n.infraEnv, n.labelledZone) !== null));
  const apply = (edited: string | null, what: string) => {
    refuse(edited === null ? what : null);
    if (edited !== null) onChange(edited);
  };
  const empty = removed.filter((p) => p.empty);
  const kept = removed.filter((p) => !p.empty);
  const lines = [
    ...added.map((pool) => (
      <AddedLines
        key={`added-${pool.index}`}
        pool={pool}
        twice={twice(pool)}
        onName={(name) => apply(withName(text, pool.index, name), "write its name")}
        onZone={(zone) => apply(withZoneLabel(text, pool.index, zone), `write ${ZONE_LABEL}: ${zone} in its nodeLabels`)}
      />
    )),
    ...kept.map((p) => (
      <Line key={`kept-${p.name}`} tone="alert" testId="edit-nodepool-names-removed-refused">
        NodePool <span className="font-mono">{p.name}</span> has replicas: day1 refuses removing it.{" "}
        <Link
          href={nodesHref}
          target="_blank"
          className="inline-flex items-center gap-0.5 underline decoration-current/40 underline-offset-2 transition-colors duration-150 hover:decoration-current"
          data-testid="edit-nodepool-names-removed-scale"
        >
          Scale it to 0
          <ArrowUpRight className="size-3" aria-hidden />
        </Link>{" "}
        first.
      </Line>
    )),
    ...(empty.length > 0
      ? [
          <Line key="removed" tone="status" testId="edit-nodepool-names-removed">
            Merging deletes {empty.map((p) => p.name).join(", ")} (empty)
          </Line>,
        ]
      : []),
    ...(refused ? [<Line key="refused" tone="alert" testId="edit-refused">Can&apos;t {refused} here: the file&apos;s layout needs YAML</Line>] : []),
  ];
  if (lines.length === 0) return null;
  return (
    <ul className="space-y-1.5 border-b border-border/60 px-3 py-2 text-xs" aria-label="Checks" data-testid="edit-checks">
      {lines}
    </ul>
  );
}
