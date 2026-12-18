"use client";

import { useId, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { CheckCircle2, Loader2 } from "lucide-react";
import { ProblemList } from "@/components/common/problem-list";
import { useMces } from "@/components/infrastructure/use-infrastructure";
import { Segmented } from "@/components/specs/flavor-editor/controls";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { approvalHref } from "@/lib/approvals";
import { draftProblems, freezeDocument, toLocalInput, type FreezeDraft } from "@/lib/freezes";
import { cn } from "@/lib/utils";
import { writeErrorTitle } from "@/lib/write-errors";
import type { MRDetail, Mce } from "@/types";
import { useFreezeWrite } from "./use-freezes";

const inputClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 placeholder:text-muted-foreground/60 dark:bg-input/30";

const STARTS = [
  { value: "now", label: "Now" },
  { value: "pick", label: "Pick a time" },
] as const;

const SCOPES = [
  { value: "platform", label: "Whole platform" },
  { value: "some", label: "Sites and MCEs" },
] as const;

function Field({ id, label, children }: { id?: string; label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 content-start gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">
        {id ? <label htmlFor={id}>{label}</label> : label}
      </span>
      {children}
    </div>
  );
}

/** A name to toggle: pressed while it is in the freeze's scope. */
function Chip({ name, on, onToggle, strong = false }: { name: string; on: boolean; onToggle: () => void; strong?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onToggle}
      className={cn(
        "h-7 rounded-md border px-2 text-xs transition-[background-color,border-color,transform] duration-150 ease-out active:scale-[0.97]",
        strong ? "font-medium" : "font-mono",
        on ? "border-red-600/60 bg-red-600/10 text-red-700 dark:text-red-300" : "border-input text-muted-foreground hover:text-foreground"
      )}
    >
      {name}
    </button>
  );
}

/** The day1 repo's sites, each with its MCEs: a site holds all of them, an MCE only itself. */
function ScopePicker({ mces, draft, set }: { mces: Mce[]; draft: FreezeDraft; set: (patch: Partial<FreezeDraft>) => void }) {
  const bySite = useMemo(() => {
    const sites = new Map<string, string[]>();
    for (const m of mces) sites.set(m.site, [...(sites.get(m.site) ?? []), m.name]);
    return [...sites.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [mces]);
  const toggle = (list: string[], name: string) => (list.includes(name) ? list.filter((n) => n !== name) : [...list, name]);
  return (
    <ul className="grid max-h-56 gap-2 overflow-y-auto rounded-lg border bg-muted/30 p-2.5" data-testid="freeze-scope-picker">
      {bySite.map(([site, names]) => {
        const whole = draft.sites.includes(site);
        return (
          <li key={site} className="flex flex-wrap items-center gap-1.5">
            <Chip name={site} strong on={whole} onToggle={() => set({ sites: toggle(draft.sites, site) })} />
            {!whole &&
              names.map((name) => (
                <Chip key={name} name={name} on={draft.mces.includes(name)} onToggle={() => set({ mces: toggle(draft.mces, name) })} />
              ))}
          </li>
        );
      })}
    </ul>
  );
}

/** Saved: the merge request is open and waits for a second admin. */
function Opened({ mr, onClose }: { mr: MRDetail; onClose: () => void }) {
  return (
    <div className="grid gap-5" data-testid="freeze-opened">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <CheckCircle2 aria-hidden className="size-5 text-status-ready" />
          Waiting for a second admin
        </DialogTitle>
        <DialogDescription>
          MR !{mr.iid} is open. Nothing is frozen until another admin approves it in Approvals.
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>Close</Button>
        <Link href={approvalHref(mr)} onClick={onClose} className="inline-flex h-8 items-center rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground">
          Open in Approvals
        </Link>
      </DialogFooter>
    </div>
  );
}

/**
 * The red button's dialog (ADR-0079): why, until when, from when and where.
 * Saving opens the freeze policy's merge request, `Create policy freeze-…`,
 * and says it waits for a second admin. Mount it while open.
 */
export function FreezeDialog({ onClose }: { onClose: () => void }) {
  const reasonId = useId();
  const untilId = useId();
  const fromId = useId();
  const [now] = useState(() => new Date());
  const [draft, setDraft] = useState<FreezeDraft>(() => ({
    reason: "",
    until: toLocalInput(new Date(now.getTime() + 4 * 3600_000)),
    from: null,
    sites: [],
    mces: [],
  }));
  const [scoped, setScoped] = useState(false);
  const mces = useMces();
  const write = useFreezeWrite();
  const set = (patch: Partial<FreezeDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const sent: FreezeDraft = scoped ? draft : { ...draft, sites: [], mces: [] };
  const problems = [...draftProblems(sent, new Date()), ...(scoped && !sent.sites.length && !sent.mces.length ? ["Pick a site or an MCE"] : [])];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (problems.length > 0 || write.isPending) return;
    write.mutate({ action: "create", document: freezeDocument(sent, new Date()) });
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !write.isPending) onClose(); }}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto" showCloseButton={false} data-testid="freeze-dialog">
        {write.data ? (
          <Opened mr={write.data} onClose={onClose} />
        ) : (
          <form onSubmit={submit} className="grid gap-5">
            <DialogHeader>
              <DialogTitle>Freeze changes</DialogTitle>
              <DialogDescription>No change lands in its scope until it ends. A second admin approves it first.</DialogDescription>
            </DialogHeader>
            <Field id={reasonId} label="Reason">
              <input id={reasonId} autoFocus className={inputClass} value={draft.reason} maxLength={300} placeholder="Storage incident in site2" onChange={(e) => set({ reason: e.target.value })} data-testid="freeze-reason" />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Starts">
                <Segmented options={STARTS} value={draft.from === null ? "now" : "pick"} onChange={(v) => set({ from: v === "now" ? null : toLocalInput(now) })} label="Starts" testId="freeze-starts" className="w-fit" />
                {draft.from !== null && (
                  <input id={fromId} type="datetime-local" aria-label="Starts at" className={inputClass} value={draft.from} onChange={(e) => set({ from: e.target.value })} data-testid="freeze-from" />
                )}
              </Field>
              <Field id={untilId} label="Until">
                <input id={untilId} type="datetime-local" className={inputClass} value={draft.until} onChange={(e) => set({ until: e.target.value })} data-testid="freeze-until" />
                <span className="text-[11px] text-muted-foreground">Your time; the file keeps UTC</span>
              </Field>
            </div>
            <Field label="Scope">
              <Segmented options={SCOPES} value={scoped ? "some" : "platform"} onChange={(v) => setScoped(v === "some")} label="Scope" testId="freeze-scope" className="w-fit" />
              {scoped && <ScopePicker mces={mces.data ?? []} draft={draft} set={set} />}
            </Field>
            {write.error != null && <ProblemList error={write.error} title={writeErrorTitle(write.error, "The freeze was not opened")} />}
            <DialogFooter>
              {problems.length > 0 && draft.reason && (
                <p className="mr-auto self-center text-xs text-muted-foreground" data-testid="freeze-problem">{problems[0]}</p>
              )}
              <Button type="button" variant="outline" onClick={onClose} disabled={write.isPending}>Cancel</Button>
              <Button type="submit" variant="destructive" disabled={problems.length > 0 || write.isPending} data-testid="freeze-save">
                {write.isPending && <Loader2 className="animate-spin" aria-hidden />}
                Open MR
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
