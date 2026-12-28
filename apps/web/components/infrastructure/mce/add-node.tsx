"use client";

import { useState } from "react";
import { CirclePlus } from "lucide-react";
import { StartButton } from "@/components/inventory/start-button";
import { useMceRuns } from "@/lib/mce-runs";
import type { Availability, Mce } from "@/types";
import { AddNodeDialog } from "./add-node-dialog";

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
 * Add node (ADR-0082), beside an MCE's or a seed's own nodes: a server joins
 * that cluster itself. Inventory Management's Install servers makes a server
 * an Agent for the hosted clusters instead.
 */
export function AddNode({ mce }: { mce: Pick<Mce, "site" | "name"> }) {
  const availability = useAddNodeAvailability();
  const [open, setOpen] = useState(false);
  return (
    <>
      <StartButton
        availability={availability} target={{ site: mce.site, mce: mce.name }} onOpen={() => setOpen(true)}
        off="Adding a node is off on this Wingman." testId="add-node" variant="outline"
      >
        <CirclePlus aria-hidden />
        Add node
      </StartButton>
      {open && <AddNodeDialog mce={mce.name} onClose={() => setOpen(false)} />}
    </>
  );
}
