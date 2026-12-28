"use client";

import { useId, useState } from "react";
import { toast } from "sonner";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Plus } from "lucide-react";
import { ProblemList } from "@/components/common/problem-list";
import { FrozenHint } from "@/components/freezes/frozen-hint";
import { useFrozen } from "@/components/freezes/use-freezes";
import { buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { PLATFORM } from "@/lib/freezes";
import { isSettledStart, startRefusal, useCreateMce, useMceRuns, useMceValues } from "@/lib/mce-runs";
import { draftText, sourceOf, valuesToSend } from "@/lib/mce-values";
import { mceValuesProblem, nameProblem, namesBeingCreated, newMceName, siteChoices } from "@/lib/new-mce";
import type { Mce } from "@/types";
import { CreateMceFields, type MceInputs } from "./create-mce-fields";
import { CreateMceValues } from "./create-mce-values";

/** In the values while the site has no free name: Create is then held anyway. */
const NO_NAME = "<name>";

/** Why Create cannot be sent whatever the choices are: day1's reason, or that it is not known yet; `null` when it can. */
function useUnavailable(): string | null {
  const runs = useMceRuns();
  if (runs.data) return runs.data.create.available ? null : (runs.data.create.detail ?? "Creating an MCE is off on this Wingman.");
  return runs.error ? `Whether creating is available here could not be read: ${runs.error.message}` : "Reading whether creating is available here…";
}

/**
 * The name the dialog creates: the next free one for the choices, but the one
 * sent once a start is under way or has no answer, since the lists behind the
 * dialog are then read again and the next free letter moves on.
 */
function useName(mces: readonly Mce[] | undefined, inputs: MceInputs, sent: string | null): string | null {
  const creating = namesBeingCreated(useMceRuns().data?.runs ?? []);
  return sent ?? (inputs.site && mces ? newMceName(mces, inputs.site, inputs.lifecycle, creating) : null);
}

/** The new MCE's `values.yaml` for the choices: the file it starts from, its text, and whether it is still being read. */
function useValues(inputs: MceInputs, name: string | null) {
  const read = useMceValues();
  const files = read.data ?? [];
  const source = inputs.site === null ? null : sourceOf(inputs.values, files, inputs.site, inputs.lifecycle);
  const text = inputs.site === null ? "" : draftText(inputs.values, source, files, name ?? NO_NAME);
  return { files, source, text, problem: mceValuesProblem(text), reading: read.isPending, readError: read.data ? null : read.error };
}

/**
 * Create a Customer MCE through the platform's create-upi-cluster workflow
 * (ADR-0082): the site and the lifecycle make the name; the version and the
 * sizes are the site profile's, and its values start as another MCE's of the
 * site. It builds real VMs, so the button says the name it creates. Sent
 * once and never retried; after an unanswered start it sends nothing more.
 * Mount it while open: its state is one create's.
 */
function CreateMceDialog({ mces, onClose }: { mces: readonly Mce[] | undefined; onClose: () => void }) {
  const reasonId = useId();
  const [inputs, setInputs] = useState<MceInputs>({ site: null, lifecycle: "prod", values: {} });
  const sites = useQuery<string[]>({ queryKey: day1Keys.fleet.sites, queryFn: day1Api.fleet.sites, staleTime: 60_000 });
  const create = useCreateMce();
  const settled = isSettledStart(create.error);
  const pending = create.isPending;
  const unavailable = useUnavailable();
  const frozen = useFrozen({ site: inputs.site });
  const name = useName(mces, inputs, pending || settled ? (create.variables?.body.name ?? null) : null);
  const badName = name ? nameProblem(name) : null;
  const values = useValues(inputs, name);
  const ready = inputs.site !== null && name !== null && badName === null && !values.reading && values.problem === null;
  const canCreate = ready && unavailable === null && frozen === null && !pending && !settled;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canCreate || inputs.site === null || name === null) return;
    const file = valuesToSend(values.text);
    create.mutate(
      { site: inputs.site, body: { name, ...(file === undefined ? {} : { values: file }) } },
      {
        onSuccess: () => {
          toast.success(`Creating ${name}`, { description: "Its steps show above the list." });
          onClose();
        },
      }
    );
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl" showCloseButton={false} data-testid="create-mce-dialog">
        <form onSubmit={submit} className="grid min-w-0 gap-4">
          <DialogHeader>
            <DialogTitle>Create a Customer MCE</DialogTitle>
            <DialogDescription>Installs it on vSphere, then opens a merge request that a person merges.</DialogDescription>
          </DialogHeader>
          <CreateMceFields
            sites={siteChoices(sites.data ?? [], mces ?? [])} inputs={inputs} onChange={setInputs} name={name} mcesRead={mces !== undefined}
            nameProblem={badName} disabled={pending || settled}
          />
          {inputs.site !== null && (
            <CreateMceValues
              {...values} site={inputs.site} name={name ?? NO_NAME} disabled={pending || settled}
              onChange={(next) => setInputs((now) => ({ ...now, values: next }))}
            />
          )}
          {Boolean(create.error) && (
            <div data-testid="create-mce-error">
              <ProblemList error={create.error} title={startRefusal(create.error, "the creates above the list")} />
            </div>
          )}
          <DialogFooter className="sm:items-center">
            {unavailable && (
              <p id={reasonId} className="text-xs text-pretty text-muted-foreground sm:mr-auto" data-testid="create-mce-unavailable">{unavailable}</p>
            )}
            <button type="button" onClick={onClose} disabled={pending} className={buttonVariants({ variant: "outline" })}>
              {settled ? "Close" : "Cancel"}
            </button>
            <FrozenHint freeze={frozen} testId="create-mce-submit-frozen">
              <button
                type="submit" disabled={!canCreate} aria-describedby={unavailable ? reasonId : undefined}
                className={buttonVariants({ className: "min-w-0" })} data-testid="create-mce-submit"
              >
                {pending && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
                {pending ? "Starting…" : <span className="truncate">Create {name ?? "MCE"}</span>}
              </button>
            </FrozenHint>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Customer MCEs' Create MCE (ADR-0082), an admin's as the whole Infrastructure
 * workspace is. It opens also where creating is off, to say why; a change
 * freeze over the whole platform holds it, and one over a site its Create.
 * With no `mces` (not read) there is no name to create: the free letter is unknown.
 */
export function CreateMce({ mces }: { mces: readonly Mce[] | undefined }) {
  const [open, setOpen] = useState(false);
  const frozen = useFrozen(PLATFORM);
  return (
    <>
      <FrozenHint freeze={frozen} testId="create-mce-frozen">
        <button type="button" onClick={() => setOpen(true)} disabled={frozen !== null} className={buttonVariants({ variant: "outline", size: "sm" })} data-testid="create-mce">
          <Plus aria-hidden />
          Create MCE
        </button>
      </FrozenHint>
      {open && <CreateMceDialog mces={mces} onClose={() => setOpen(false)} />}
    </>
  );
}
