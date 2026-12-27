"use client";

import { useId, useState } from "react";
import { toast } from "sonner";
import { ChevronRight, Info, Loader2, TriangleAlert } from "lucide-react";
import { Hint } from "@/components/common/hint";
import { ProblemList } from "@/components/common/problem-list";
import { Segmented } from "@/components/specs/flavor-editor/controls";
import { buttonVariants } from "@/components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { BOND_MODES, DEFAULT_BOND, diskProblem, nodeRequest } from "@/lib/inventory/add-node";
import { isSettledStart, startRefusal, useAddMceNode, useNodeCandidates } from "@/lib/mce-runs";
import type { BondMode } from "@/types";
import { NodeServerPicker } from "./node-server-picker";

const DISK_HINT = (
  <>
    The disk OpenShift is installed on. A name like /dev/sda can move to another disk between boots; a by-path link cannot. For
    its ID_PATH, run on the server: <span className="font-mono">udevadm info -q property -n /dev/sda</span>
  </>
);

/** The install disk: required, with no default (a wrong one is wiped), and why it is not one yet once the field is left. */
function DiskField({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled: boolean }) {
  const id = useId();
  const [left, setLeft] = useState(false);
  const problem = left && value.trim() ? diskProblem(value) : null;
  return (
    <div className="grid min-w-0 gap-1">
      <span className="flex min-h-6 items-center gap-1 text-xs font-medium text-muted-foreground">
        <label htmlFor={id}>Install disk</label>
        <Hint hint={DISK_HINT} label="About Install disk" testId="node-disk-hint">
          <Info aria-hidden className="h-3 w-3" />
        </Hint>
      </span>
      <input
        id={id} value={value} onChange={(e) => onChange(e.target.value)} onBlur={() => setLeft(true)} disabled={disabled} required
        autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="/dev/disk/by-path/…"
        aria-invalid={problem !== null} aria-describedby={problem ? `${id}-wiped ${id}-problem` : `${id}-wiped`} data-testid="node-disk"
        className="h-9 w-full min-w-0 rounded-lg border border-input bg-background px-3 font-mono text-sm outline-none placeholder:text-muted-foreground/60 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-status-error dark:bg-input/30"
      />
      {problem && <p id={`${id}-problem`} className="text-xs text-status-error-fg" data-testid="node-disk-problem">{problem}</p>}
      <p id={`${id}-wiped`} className="flex items-center gap-1.5 text-xs text-status-warning-fg" data-testid="node-disk-wiped">
        <TriangleAlert aria-hidden className="h-3.5 w-3.5 shrink-0" />
        Everything on this disk is wiped.
      </p>
    </div>
  );
}

const BOND_OPTIONS = BOND_MODES.map((value) => ({ value, label: value }));

/** The bond mode, folded away: the default fits the switch ports. */
function BondField({ value, onChange, disabled }: { value: BondMode; onChange: (v: BondMode) => void; disabled: boolean }) {
  return (
    <Collapsible className="grid min-w-0 gap-1">
      <div className="flex items-center gap-1">
        <CollapsibleTrigger className="group flex min-h-6 items-center gap-1 rounded text-xs font-medium text-muted-foreground hover:text-foreground" data-testid="node-bond-toggle">
          <ChevronRight aria-hidden className="h-3.5 w-3.5 transition-transform duration-150 group-aria-expanded:rotate-90" />
          Bond mode <span className="font-mono font-normal">· {value}</span>
        </CollapsibleTrigger>
        <Hint hint="How the node's two network cards are joined. The switch ports are set up for 802.3ad." label="About Bond mode">
          <Info aria-hidden className="h-3 w-3 text-muted-foreground" />
        </Hint>
      </div>
      <CollapsiblePanel>
        <Segmented options={BOND_OPTIONS} value={value} onChange={(next) => { if (!disabled) onChange(next); }} label="Bond mode" testId="node-bond" className="w-fit" />
      </CollapsiblePanel>
    </Collapsible>
  );
}

/**
 * Add one free server to an MCE or a seed itself, through the platform's
 * add-server-to-upi workflow (ADR-0082). Its disk is wiped, so the disk has
 * no default and the button names the server. Sent once and never retried;
 * after an unanswered start it sends nothing more. Mount it while open: its
 * state is one start's.
 */
export function AddNodeDialog({ mce, onClose }: { mce: string; onClose: () => void }) {
  const [picked, setPicked] = useState<string | null>(null);
  const [disk, setDisk] = useState("");
  const [bond, setBond] = useState<BondMode>(DEFAULT_BOND);
  const candidates = useNodeCandidates(mce);
  const add = useAddMceNode(mce);
  const pending = add.isPending;
  const settled = isSettledStart(add.error);
  // Read again behind the dialog: a server that is no longer offered is no longer picked
  const server = pending || settled ? picked : (candidates.data?.servers.find((s) => s.name === picked && s.reason === null)?.name ?? null);
  const body = nodeRequest(server, disk, bond);
  const canAdd = body !== null && !pending && !settled;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canAdd || body === null) return;
    add.mutate(body, {
      onSuccess: () => {
        toast.success(`Adding ${body.server_name}`, { description: `To ${mce}. Its run shows under Runs.` });
        onClose();
      },
    });
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl" showCloseButton={false} data-testid="add-node-dialog">
        <form onSubmit={submit} className="grid min-w-0 gap-4" noValidate>
          <DialogHeader>
            <DialogTitle className="leading-snug">Add a node to <span className="font-mono text-[15px] break-all">{mce}</span></DialogTitle>
            <DialogDescription>The server becomes a node of this cluster itself, not an Agent for hosted clusters.</DialogDescription>
          </DialogHeader>
          <NodeServerPicker
            candidates={candidates.data} isLoading={candidates.isLoading} error={candidates.error} picked={server} onPick={setPicked}
            disabled={pending || settled}
          />
          <DiskField value={disk} onChange={setDisk} disabled={pending || settled} />
          <BondField value={bond} onChange={setBond} disabled={pending || settled} />
          {Boolean(add.error) && (
            <div data-testid="add-node-error">
              <ProblemList error={add.error} title={startRefusal(add.error, "Runs")} />
            </div>
          )}
          <DialogFooter>
            <button type="button" onClick={onClose} disabled={pending} className={buttonVariants({ variant: "outline" })}>
              {settled ? "Close" : "Cancel"}
            </button>
            <button type="submit" disabled={!canAdd} className={buttonVariants({ className: "min-w-0" })} data-testid="add-node-submit">
              {pending && <Loader2 aria-hidden className="h-4 w-4 animate-spin" />}
              {pending ? "Starting…" : <span className="truncate">Add {server ?? "node"}</span>}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
