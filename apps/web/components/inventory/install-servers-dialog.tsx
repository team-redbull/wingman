"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ProblemList } from "@/components/common/problem-list";
import { useAddServers, useCandidates } from "@/lib/api/inventory";
import { chosenInfraEnv, poolIn, type InstallTarget } from "@/lib/inventory/install";
import { addRequest, isSettled, refusalTitle, startSummary, type AddMode } from "@/lib/inventory/start";
import { keptAt, needsFixChosen, withMaxHealth } from "@/lib/inventory/waiver";
import type { Candidate, InventoryRun, MaxHealth, MceInventory } from "@/types";
import { InstallServerChoice, InstallTruths } from "./install-server-choice";
import { InstallTargetFields } from "./install-target-fields";
import { InstallWaiverConfirm } from "./install-waiver-confirm";

type Step = "choose" | "confirm";

const HEADINGS: Record<Step, { title: string; description: string }> = {
  choose: {
    title: "Install servers",
    description: "Into an MCE's InfraEnv pool, through the platform's add-server-to-mce workflow.",
  },
  confirm: {
    title: "Install below HEALTHY?",
    description: "The request accepts server-scan health below HEALTHY (the workflow's max_health). Nothing is sent until you confirm.",
  },
};

/** The submit's words: `Install 2`, `Install 2…` when a confirmation comes next, the tier it accepts on that step. */
function submitLabel(step: Step, pending: boolean, size: number, confirmNext: boolean, tier: MaxHealth): string {
  if (pending) return "Starting…";
  if (step === "confirm") return `Install, accepting ${tier}`;
  const label = `Install ${size > 0 ? size : ""}`.trim();
  return confirmNext ? `${label}…` : label;
}

/**
 * Install servers into an MCE's InfraEnv pool through the platform's
 * add-server-to-mce workflow (ADR-0057 and its amendments), as the
 * orchestrator's own form does: pick the MCE and the pool (or type an
 * InfraEnv), then let the pool pick N or name them. It needs no live status:
 * the workflow checks the MCE has the InfraEnv before it takes a server. Max health below
 * HEALTHY, for a pool draw or named servers, leads to a confirmation step;
 * only its confirm sends the workflow's `max_health` (ADR-0057's 2026-12-05
 * amendments). Lowering Max health unchecks the servers it no longer takes. Sent once and
 * never retried; after an unanswered start it sends nothing more. Mount it
 * while open: its state is one start's. `initial` preselects a pool (its
 * row's Install).
 */
export function InstallServersDialog({
  mces,
  runs,
  initial,
  onClose,
}: {
  mces: MceInventory[];
  runs: InventoryRun[];
  initial: InstallTarget;
  onClose: () => void;
}) {
  const [mce, setMce] = useState<string | null>(initial.mce);
  const [picked, setPicked] = useState<string | null>(initial.infraEnv);
  const [typed, setTyped] = useState("");
  const [mode, setMode] = useState<AddMode>("count");
  const [count, setCount] = useState(1);
  const [names, setNames] = useState<string[]>([]);
  const [maxHealth, setMaxHealth] = useState<MaxHealth>("HEALTHY");
  // The servers that need a fix as the person confirms them: a refresh of the list does not change what is confirmed
  const [confirming, setConfirming] = useState<Candidate[] | null>(null);
  const step: Step = confirming !== null ? "confirm" : "choose";
  const belowHealthy = maxHealth !== "HEALTHY";
  const add = useAddServers();
  const infraEnv = chosenInfraEnv(picked, typed);
  const pool = mce && infraEnv ? { mce, infraEnv } : null;
  // The picker's read (one cache entry): which of the chosen servers need a fix
  const candidates = useCandidates(pool?.mce ?? "", pool?.infraEnv ?? "", { enabled: mode === "named" && pool !== null });
  const fix = mode === "named" ? needsFixChosen(names, candidates.data?.candidates) : [];
  const body = addRequest(mode, count, names);
  const settled = isSettled(add.error);
  const pending = add.isPending;
  const canSubmit = pool !== null && body !== null && !pending && !settled;
  const size = mode === "count" ? (Number.isInteger(count) ? count : 0) : names.length;

  const chooseMce = (next: string | null) => {
    setMce(next);
    setPicked(null);
    setTyped("");
    setNames([]);
  };
  const choosePool = (next: string | null) => {
    setPicked(next);
    setNames([]);
  };
  const chooseMaxHealth = (next: MaxHealth) => {
    setMaxHealth(next);
    setNames((chosen) => keptAt(chosen, candidates.data?.candidates, next));
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || pool === null || body === null) return;
    if (confirming === null && belowHealthy) {
      setConfirming(fix);
      return;
    }
    add.mutate(
      { ...pool, body: withMaxHealth(body, maxHealth) },
      {
        onSuccess: (result) => {
          toast.success(startSummary(result), { description: `${pool.infraEnv} on ${pool.mce}` });
          onClose();
        },
      }
    );
  };
  const back = () => {
    add.reset();
    setConfirming(null);
  };
  const heading = HEADINGS[step];

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
      {/* Wide, so a long list of servers reads in full; it scrolls within the screen's height */}
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl lg:max-w-4xl"
        showCloseButton={false}
        data-testid="add-servers-dialog"
      >
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{heading.title}</DialogTitle>
            <DialogDescription>{heading.description}</DialogDescription>
          </DialogHeader>
          {confirming !== null ? (
            <InstallWaiverConfirm servers={confirming} total={size} tier={maxHealth} mode={mode} />
          ) : (
            <>
              <InstallTargetFields
                mces={mces}
                runs={runs}
                mce={mce}
                picked={picked}
                typed={typed}
                onMce={chooseMce}
                onPicked={choosePool}
                onTyped={(name) => { setTyped(name); setNames([]); }}
                disabled={pending || settled}
              />
              <InstallTruths />
              <InstallServerChoice
                pool={pool}
                counts={poolIn(mces.find((m) => m.mce === mce), infraEnv)}
                needsFix={fix.length}
                mode={mode}
                count={count}
                names={names}
                maxHealth={maxHealth}
                onMode={setMode}
                onCount={setCount}
                onNames={setNames}
                onMaxHealth={chooseMaxHealth}
                disabled={pending}
              />
            </>
          )}
          {Boolean(add.error) && (
            <div data-testid="add-servers-error">
              <ProblemList error={add.error} title={refusalTitle(add.error)} />
            </div>
          )}
          <DialogFooter>
            {step === "confirm" && !settled ? (
              <button type="button" onClick={back} disabled={pending} className={buttonVariants({ variant: "outline" })}>
                Back
              </button>
            ) : (
              <button type="button" onClick={onClose} disabled={pending} className={buttonVariants({ variant: "outline" })}>
                {settled ? "Close" : "Cancel"}
              </button>
            )}
            <button
              type="submit"
              disabled={!canSubmit}
              className={buttonVariants({ variant: step === "confirm" ? "destructive" : "default" })}
            >
              {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              {submitLabel(step, pending, size, belowHealthy, maxHealth)}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
