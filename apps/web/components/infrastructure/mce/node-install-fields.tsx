"use client";

import { useId, useState } from "react";
import { ChevronRight, Info, TriangleAlert } from "lucide-react";
import { Hint } from "@/components/common/hint";
import { Segmented } from "@/components/specs/flavor-editor/controls";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@/components/ui/collapsible";
import { BOND_MODES, diskProblem, wipedNote } from "@/lib/add-node";
import type { BondMode } from "@/types";

const DISK_HINT = (
  <>
    The disk OpenShift is installed on. A name like /dev/sda can move to another disk between boots; a by-path link cannot. For
    its ID_PATH, run on the server: <span className="font-mono">udevadm info -q property -n /dev/sda</span>
  </>
);

/** The install disk: required, with no default (a wrong one is wiped), and why it is not one yet once the field is left. */
export function DiskField({ value, onChange, servers, disabled }: {
  value: string;
  onChange: (v: string) => void;
  /** How many servers it is wiped on. */
  servers: number;
  disabled: boolean;
}) {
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
      <p id={`${id}-wiped`} className="flex items-start gap-1.5 text-xs text-status-warning-fg" data-testid="node-disk-wiped">
        <TriangleAlert aria-hidden className="mt-px h-3.5 w-3.5 shrink-0" />
        {wipedNote(servers)}
      </p>
    </div>
  );
}

const BOND_OPTIONS = BOND_MODES.map((value) => ({ value, label: value }));

/** The bond mode, folded away: the default fits the switch ports. */
export function BondField({ value, onChange, disabled }: { value: BondMode; onChange: (v: BondMode) => void; disabled: boolean }) {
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
