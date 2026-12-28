"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { ProblemList } from "@/components/common/problem-list";
import { buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DEFAULT_BOND, addLabel, choiceSize, namedChoice, nodesRequest, pickChoice, serverPools } from "@/lib/add-node";
import { startSummary, type AddMode } from "@/lib/inventory/start";
import { isSettledStart, startRefusal, useAddMceNodes, useNodeCandidates } from "@/lib/mce-runs";
import type { AddServersResult, BondMode } from "@/types";
import { BondField, DiskField } from "./node-install-fields";
import { NodePoolPick } from "./node-pool-pick";
import { NodeServerPicker } from "./node-server-picker";

/** What started, in a toast; one that did not start is said with its reason. */
function announce(result: AddServersResult, mce: string) {
  const error = result.runs.find((run) => run.error)?.error;
  const say = result.failed > 0 ? toast.warning : toast.success;
  say(startSummary(result), { description: error ?? `To ${mce}. They show under Nodes.` });
}

/**
 * Add free servers to an MCE or a seed itself, through the platform's
 * add-server-to-upi workflow (ADR-0082), as Install servers does for a pool:
 * let the workflow pick by server type and zone, or choose them. Their disk is
 * wiped, so it has no default. Sent once and never retried; after an
 * unanswered start it sends nothing more. Mount it while open: its state is
 * one start's.
 */
export function AddNodeDialog({ mce, onClose }: { mce: string; onClose: () => void }) {
  const [mode, setMode] = useState<AddMode>("count");
  const [type, setType] = useState<string | null>(null);
  const [zone, setZone] = useState<string | null>(null);
  const [count, setCount] = useState(1);
  const [picked, setPicked] = useState<string[]>([]);
  const [disk, setDisk] = useState("");
  const [bond, setBond] = useState<BondMode>(DEFAULT_BOND);
  const candidates = useNodeCandidates(mce);
  const add = useAddMceNodes(mce);
  const pending = add.isPending;
  const settled = isSettledStart(add.error);
  const held = pending || settled;
  const servers = candidates.data?.servers ?? [];
  // Read again behind the dialog: a server that is no longer offered is no longer chosen
  const offered = new Set(servers.filter((s) => s.reason === null).map((s) => s.name));
  const names = held ? picked : picked.filter((name) => offered.has(name));
  const pools = serverPools(servers);
  // The only type there is needs no choosing
  const pool = pools.find((p) => p.type === type) ?? (pools.length === 1 ? pools[0] : null);
  const now = mode === "count" ? pickChoice(pool, zone, count) : namedChoice(names);
  // What was sent stays on the button: the servers it took are no longer ready
  const [sent, setSent] = useState(now);
  const choice = held ? sent : now;
  const body = nodesRequest(choice, disk, bond);
  const canAdd = body !== null && !held;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canAdd || body === null) return;
    setSent(choice);
    add.mutate(body, {
      onSuccess: (result) => {
        announce(result, mce);
        onClose();
      },
    });
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl" showCloseButton={false} data-testid="add-node-dialog">
        <form onSubmit={submit} className="grid min-w-0 gap-4" noValidate>
          <DialogHeader>
            <DialogTitle className="leading-snug">Add nodes to <span className="font-mono text-[15px] break-all">{mce}</span></DialogTitle>
            <DialogDescription>The servers become nodes of this cluster itself, not Agents for hosted clusters.</DialogDescription>
          </DialogHeader>
          <Tabs value={mode} onValueChange={(value) => setMode(value as AddMode)}>
            <TabsList>
              <TabsTrigger value="count" disabled={held}>Let the pool pick</TabsTrigger>
              <TabsTrigger value="named" disabled={held}>Choose servers</TabsTrigger>
            </TabsList>
          </Tabs>
          {mode === "named" ? (
            <NodeServerPicker
              candidates={candidates.data} isLoading={candidates.isLoading} error={candidates.error} picked={names} onPick={setPicked} disabled={held}
            />
          ) : candidates.isLoading ? (
            <Skeleton className="h-16 w-full rounded-lg" />
          ) : candidates.error && !candidates.data ? (
            <ProblemList error={candidates.error} title="The free servers could not be read" />
          ) : (
            <NodePoolPick
              pools={pools} pool={pool} zone={zone} count={count} disabled={held}
              onType={(next) => { setType(next); setZone(null); }} onZone={setZone} onCount={setCount}
            />
          )}
          <DiskField value={disk} onChange={setDisk} servers={choiceSize(choice)} disabled={held} />
          <BondField value={bond} onChange={setBond} disabled={held} />
          {Boolean(add.error) && (
            <div data-testid="add-node-error">
              <ProblemList error={add.error} title={startRefusal(add.error, "Nodes")} />
            </div>
          )}
          <DialogFooter>
            <button type="button" onClick={onClose} disabled={pending} className={buttonVariants({ variant: "outline" })}>
              {settled ? "Close" : "Cancel"}
            </button>
            <button type="submit" disabled={!canAdd} className={buttonVariants({ className: "min-w-0" })} data-testid="add-node-submit">
              {pending && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
              {pending ? "Starting…" : <span className="truncate">{addLabel(choice)}</span>}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
