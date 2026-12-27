"use client";

import { useState } from "react";
import { CirclePlus, Info } from "lucide-react";
import { Hint } from "@/components/common/hint";
import { useMceRuns } from "@/lib/mce-runs";
import type { Availability, MceInventory } from "@/types";
import { AddNodeDialog } from "./add-node-dialog";
import { StartButton } from "./start-button";

/** Whether a node may be added here: day1's word, or that it could not be read. */
function useAddNodeAvailability(): Availability {
  const runs = useMceRuns();
  if (runs.data) return runs.data.add_node;
  return {
    available: false,
    detail: runs.error ? `Whether adding a node is available here could not be read: ${runs.error.message}` : "Reading whether adding a node is available here…",
  };
}

/**
 * Add node (ADR-0082), on the MCE or seed shown: a server joins that cluster
 * itself. Install servers, beside the page's title, makes a server an Agent
 * for the hosted clusters instead; the hint tells the two apart.
 */
export function AddNode({ mce }: { mce: MceInventory }) {
  const availability = useAddNodeAvailability();
  const [open, setOpen] = useState(false);
  return (
    <span className="inline-flex items-center gap-0.5">
      <StartButton
        availability={availability} target={{ site: mce.site, mce: mce.mce }} onOpen={() => setOpen(true)}
        off="Adding a node is off on this Wingman." testId="add-node" variant="outline"
      >
        <CirclePlus aria-hidden />
        Add node
      </StartButton>
      <Hint
        hint={`Adds a server to ${mce.mce} itself, as one of its own nodes. Install servers makes Agents, for the hosted clusters.`}
        label="About Add node"
        testId="add-node-about"
      >
        <Info aria-hidden className="h-3.5 w-3.5 text-muted-foreground" />
      </Hint>
      {open && <AddNodeDialog mce={mce.mce} onClose={() => setOpen(false)} />}
    </span>
  );
}
