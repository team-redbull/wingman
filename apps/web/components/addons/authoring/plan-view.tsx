"use client";

import { ArrowRight, GitPullRequest, Network, Unplug } from "lucide-react";
import { cn } from "@/lib/utils";
import { FindingsList } from "@/components/addons/findings";
import { FilePreview } from "@/components/addons/file-preview";
import type { Adoption, AdoptionChange, AuthoringPlan, DestinationImpact } from "@/types/day2";
import { plannedFile, shown } from "./model";

/** A clusters list, folded when it is long. */
function DestinationList({ ids, label }: { ids: string[]; label: string }) {
  if (ids.length === 0) return null;
  return (
    <details className="rounded-lg border bg-muted/20 px-3 py-2 text-xs" open={ids.length <= 4}>
      <summary className="cursor-pointer font-medium">
        <Network className="mr-1.5 inline h-3.5 w-3.5 text-muted-foreground" aria-hidden />
        {label}
      </summary>
      <ul className="mt-1.5 space-y-0.5">
        {ids.map((id) => (
          <li key={id} className="break-all font-mono text-[11px] text-muted-foreground">
            {id}
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * Each key a change moves, before and after, chart defaults aside. A key
 * set to a Helm null (`after_null`) deletes the chart's own default for that
 * key, which the table says; one that is simply no longer set shows "—".
 */
function ChangesTable({ changes }: { changes: AdoptionChange[] }) {
  return (
    <table className="w-full border-collapse">
      <thead>
        <tr className="text-left text-[10px] uppercase tracking-wide text-muted-foreground">
          <th className="py-0.5 pr-2 font-semibold">Stack</th>
          <th className="py-0.5 pr-2 font-semibold">Key</th>
          <th className="py-0.5 pr-2 font-semibold">Before</th>
          <th className="py-0.5 font-semibold">After</th>
        </tr>
      </thead>
      <tbody>
        {changes.map((c) => {
          const helmNull = c.after_null === true;
          return (
            <tr key={`${c.stack}|${c.key}`} className="border-t border-border/50 font-mono text-[11px]">
              <td className="py-0.5 pr-2 font-sans">{c.stack === "deploy" ? "deploy config" : c.stack}</td>
              <td className="break-all py-0.5 pr-2">{c.key}</td>
              <td className="break-all py-0.5 pr-2">{shown(c.before)}</td>
              <td className="break-all py-0.5">
                {helmNull ? (
                  <span className="text-status-warning-fg" data-testid="helm-null">
                    null <span className="font-sans">— deletes the chart&apos;s own default for this key</span>
                  </span>
                ) : (
                  shown(c.after)
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function AdoptionCard({ adoption, needsConfirmation }: { adoption: Adoption; needsConfirmation: boolean }) {
  return (
    <li
      className={cn("space-y-2 rounded-lg border p-3 text-xs", needsConfirmation && "border-status-warning/40 bg-status-warning/5")}
      data-testid={`adopted-${adoption.name}`}
    >
      <p className="font-semibold">
        {adoption.name} <span className="break-all font-mono text-[11px] font-normal text-muted-foreground">{adoption.cluster}</span>
      </p>
      {adoption.moved.length > 0 && (
        <ul className="space-y-0.5">
          {adoption.moved.map((m) => (
            <li key={m.from} className="flex flex-wrap items-center gap-1 font-mono text-[11px]">
              <span className="break-all">{m.from}</span>
              <ArrowRight className="h-3 w-3 shrink-0 text-muted-foreground" aria-label="moves to" />
              <span className="break-all">{m.to}</span>
            </li>
          ))}
        </ul>
      )}
      {adoption.deleted.length > 0 && (
        <p className="text-muted-foreground">
          Deletes <span className="break-all font-mono text-[11px]">{adoption.deleted.join(", ")}</span>
        </p>
      )}
      {adoption.gitkeep && (
        <p className="text-muted-foreground">
          It was the cluster&apos;s last folder: <code className="break-all">{adoption.gitkeep}</code> keeps it registered.
        </p>
      )}
      {adoption.exclusion_removed && (
        <p className="text-status-warning-fg">
          An old <code>exclusions.yaml</code> entry named it for this chart: the entry goes in the same commit, or the cluster
          would lose its app.
        </p>
      )}
      {adoption.changes.length === 0 ? (
        <p className="text-status-ready-fg">Unchanged: the same Application, with the same config and values.</p>
      ) : (
        <div className="space-y-1.5">
          <p className="font-medium text-status-warning-fg">This changes the cluster&apos;s app:</p>
          <ChangesTable changes={adoption.changes} />
        </div>
      )}
    </li>
  );
}

const EFFECT_TONE: Record<string, string> = {
  changed: "bg-primary/12 text-primary",
  added: "bg-status-ready/12 text-status-ready-fg",
  removed: "bg-status-error/12 text-status-error-fg",
};

function ImpactRow({ impact }: { impact: DestinationImpact }) {
  return (
    <li className="space-y-1.5 rounded-lg border p-3 text-xs" data-testid={`impact-${impact.name}`}>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span
          className={cn(
            "rounded px-1.5 py-px text-[10px] font-semibold uppercase",
            EFFECT_TONE[impact.effect] ?? "bg-muted text-muted-foreground",
          )}
        >
          {impact.effect}
        </span>
        <span className="font-semibold">{impact.name}</span>
        {impact.app_name && <code className="break-all font-mono text-[11px] text-muted-foreground">{impact.app_name}</code>}
      </p>
      {impact.changes.length > 0 ? (
        <ChangesTable changes={impact.changes} />
      ) : impact.effect === "added" ? (
        <p className="text-muted-foreground">
          ArgoCD generates the Application again; it adopts what is still running there.
        </p>
      ) : null}
    </li>
  );
}

/** The destinations whose Application goes: what that leaves running, said as loudly as a remove. */
function OrphanWarning({ removed }: { removed: DestinationImpact[] }) {
  return (
    <div
      className="space-y-2 rounded-lg border border-status-error/40 bg-status-error/8 p-3 text-sm"
      role="note"
      data-testid="orphan-warning"
    >
      <p className="flex items-start gap-2 font-semibold text-status-error-fg">
        <Unplug className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        {removed.length === 1
          ? `The Application on ${removed[0].name} is deleted, and its workload keeps running.`
          : `The Applications on ${removed.length} destinations are deleted, and their workloads keep running.`}
      </p>
      <p className="text-xs text-foreground/90">
        Leaf apps have <code>prune: false</code>, so ArgoCD orphans what each one deployed: it stays on the cluster,
        unmanaged, and nothing updates it. To tear it down, run{" "}
        <code className="rounded bg-muted px-1">argocd app delete &lt;app&gt; --cascade</code> on that cluster&apos;s ArgoCD
        after the merge (runbook R8). Wingman has no ArgoCD access.
      </p>
      <ul className="space-y-0.5 text-xs" aria-label="Applications deleted">
        {removed.map((r) => (
          <li key={r.cluster} className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-semibold">{r.name}</span>
            <code className="break-all font-mono text-[11px] text-muted-foreground">{r.app_name ?? r.cluster}</code>
            {r.orphaned && <span className="text-status-error-fg">orphaned</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What an authoring write would do, from its dry run (ADR-0043, ADR-0053). */
export function PlanView({ plan }: { plan: AuthoringPlan }) {
  const impact = plan.impact ?? [];
  const removed = impact.filter((i) => i.effect === "removed");
  const others = impact.filter((i) => i.effect !== "removed");
  return (
    <div className="space-y-4" data-testid="authoring-plan">
      <p className="flex items-start gap-2 text-xs">
        <GitPullRequest className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" aria-hidden />
        <span className="min-w-0 break-words font-medium" data-testid="plan-title">
          {plan.title}
        </span>
      </p>
      <FindingsList findings={plan.warnings} showContext />
      {removed.length > 0 && <OrphanWarning removed={removed} />}
      {others.length > 0 && (
        <section className="space-y-2" aria-label="What changes on the destinations">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            On the destinations ({others.length})
          </p>
          <ul className="space-y-2">
            {others.map((i) => (
              <ImpactRow key={i.cluster} impact={i} />
            ))}
          </ul>
        </section>
      )}
      <div className="space-y-3">
        {plan.files.map((file) => (
          <FilePreview key={`${file.action}|${file.path}`} file={plannedFile(file)} />
        ))}
      </div>
      <DestinationList
        ids={plan.reach}
        label={`Reaches ${plan.reach.length} destination${plan.reach.length === 1 ? "" : "s"}`}
      />
      {plan.adopted.length > 0 && (
        <section className="space-y-2" aria-label="Clusters moving into the default">
          <p className="text-xs">
            <strong>
              {plan.adopted.length} cluster{plan.adopted.length === 1 ? " has" : "s have"} {plan.chart} in {plan.adopted.length === 1 ? "its" : "their"} own folder.
            </strong>{" "}
            The folder moves into the default in this merge request. The app keeps its name, so ArgoCD keeps the same
            Application: nothing is deleted, re-created or orphaned.
          </p>
          <ul className="space-y-2">
            {plan.adopted.map((a) => (
              <AdoptionCard key={a.cluster} adoption={a} needsConfirmation={plan.needs_confirmation.includes(a.cluster)} />
            ))}
          </ul>
        </section>
      )}
      {plan.notes.length > 0 && (
        <ul className="list-disc space-y-1 pl-5 text-xs text-foreground/90 marker:text-muted-foreground">
          {plan.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
