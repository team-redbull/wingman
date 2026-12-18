"use client";

import { useId, useState } from "react";
import { Check, Circle, Info, Loader2, X } from "lucide-react";
import { Hint } from "@/components/common/hint";
import { ProblemList } from "@/components/common/problem-list";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { canSave, nameProblem, OPENSHIFT_VERSION, RULES, starterButane } from "@/lib/new-config";
import { cn } from "@/lib/utils";
import { writeErrorTitle } from "@/lib/write-errors";
import type { NewConfigCheck } from "@/types";
import { useCreateConfig, useNewConfigCheck } from "./use-configs";

const inputClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 font-mono text-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 placeholder:text-muted-foreground/60 dark:bg-input/30";

/** A label and the hint mark beside it. */
function Label({ htmlFor, label, hint }: { htmlFor: string; label: string; hint: string }) {
  return (
    <span className="flex h-4 items-center gap-1 text-xs font-medium text-muted-foreground">
      <label htmlFor={htmlFor}>{label}</label>
      <Hint hint={hint} label={`About ${label}`} className="text-muted-foreground/70">
        <Info className="size-3" aria-hidden />
      </Hint>
    </span>
  );
}

/** What the name says under it: day1's problem, the file it takes, or where it is saved. */
function NameLine({ name, check }: { name: string; check: NewConfigCheck | undefined }) {
  const quick = nameProblem(name);
  const problem = quick ?? check?.name_problems[0] ?? (check?.taken ? `Taken: ${check.taken}` : null);
  if (problem) return <p className="text-[11px] text-status-error-fg" data-testid="new-config-name-problem">{problem}</p>;
  return <p className="font-mono text-[11px] text-muted-foreground" data-testid="new-config-path">{name ? `mc-files/${name}.bu` : " "}</p>;
}

/** What breaks a rule, its first clause: the why is the rule mark's hint. */
const firstClause = (detail: string) => detail.split("; ")[0];

/** Each rule as a small mark: kept, broken, or not checked yet; the first broken one's words below. */
function Checks({ check, loading }: { check: NewConfigCheck | undefined; loading: boolean }) {
  const broken = check?.checks.find((c) => c.ok === false);
  return (
    <div className={cn("grid gap-1.5 transition-opacity duration-150", loading && "opacity-70")} aria-live="polite" data-testid="new-config-checks">
      <ul className="flex flex-wrap gap-1.5">
        {RULES.map(({ rule, label, hint }) => {
          const ok = check?.checks.find((c) => c.rule === rule)?.ok ?? null;
          const Icon = ok === true ? Check : ok === false ? X : Circle;
          return (
            <li key={rule}>
              <Hint
                hint={hint}
                className={cn(
                  "h-6 gap-1 rounded-full border px-2 font-mono text-[11px]",
                  ok === true && "border-status-ready/30 bg-status-ready/10 text-status-ready-fg",
                  ok === false && "border-status-error/30 bg-status-error/10 text-status-error-fg",
                  ok === null && "border-dashed text-muted-foreground"
                )}
                testId={`new-config-rule-${rule}`}
              >
                <Icon className="size-3" aria-hidden />
                {label}
                <span className="sr-only">{ok === true ? " kept" : ok === false ? " broken" : " not checked"}</span>
              </Hint>
            </li>
          );
        })}
      </ul>
      {broken?.detail && (
        <p className="text-xs text-status-error-fg text-pretty" data-testid="new-config-problem">{firstClause(broken.detail)}</p>
      )}
    </div>
  );
}

/**
 * New machine config (ADR-0077's 2026-12-18 amendment): a name and its
 * Butane, which starts as a worker MachineConfig whose `version` is
 * `{OPENSHIFT_VERSION}`, checked by day1 as it is typed. Saving opens the
 * merge request that adds `mc-files/<name>.bu`; another admin approves it.
 * Until the Butane is edited it follows the name.
 */
export function NewConfigDialog({ onClose }: { onClose: () => void }) {
  const nameId = useId();
  const butaneId = useId();
  const [name, setName] = useState("");
  const [edited, setEdited] = useState<string | null>(null);
  const butane = edited ?? starterButane(name);
  const check = useNewConfigCheck({ name, butane });
  const write = useCreateConfig(onClose);
  const current = check.data;
  const ready = !check.isFetching && nameProblem(name) === null && canSave(current) && !write.isPending;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (ready) write.mutate({ name, butane });
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !write.isPending) onClose(); }}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto" showCloseButton={false} data-testid="new-config-dialog">
        <form onSubmit={submit} className="grid gap-5">
          <DialogHeader>
            <DialogTitle>New machine config</DialogTitle>
            <DialogDescription>Saving opens a merge request in the day1 repo; another admin approves it.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5 sm:w-80">
            <Label htmlFor={nameId} label="Name" hint="What nodepools name in their configs; saved as mc-files/<name>.bu." />
            <input
              id={nameId}
              value={name}
              onChange={(e) => setName(e.target.value.toLowerCase())}
              placeholder="worker-sctp"
              autoComplete="off"
              spellCheck={false}
              className={inputClass}
              data-testid="new-config-name"
            />
            <NameLine name={name} check={name ? current : undefined} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor={butaneId} label="Butane" hint={`Its version stays ${OPENSHIFT_VERSION}: the platform CI fills in each cluster's OpenShift version.`} />
            <textarea
              id={butaneId}
              value={butane}
              onChange={(e) => setEdited(e.target.value)}
              rows={14}
              spellCheck={false}
              className="block w-full resize-y rounded-lg border border-input bg-zinc-950 p-3 font-mono text-xs leading-5 text-zinc-200 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              data-testid="new-config-butane"
            />
            <Checks check={name ? current : undefined} loading={check.isFetching} />
          </div>
          {write.error != null && <ProblemList error={write.error} title={writeErrorTitle(write.error, "The config was not saved")} />}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={write.isPending}>Cancel</Button>
            <Button type="submit" disabled={!ready} data-testid="new-config-save">
              {write.isPending && <Loader2 className="animate-spin" aria-hidden />}
              Open MR
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
