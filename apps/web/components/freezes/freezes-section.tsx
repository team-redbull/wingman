"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Snowflake } from "lucide-react";
import { Hint } from "@/components/common/hint";
import { ProblemList } from "@/components/common/problem-list";
import { ReviewDialog } from "@/components/common/review-dialog";
import { Button } from "@/components/ui/button";
import { approvalHref } from "@/lib/approvals";
import { localTime, readOnlyBlock, scopeText, type WriteBlock } from "@/lib/freezes";
import { toastMrOpened } from "@/lib/mr-toast";
import { cn } from "@/lib/utils";
import { useShownNetwork } from "@/stores/network-store";
import type { Freeze, FreezeState, PendingFreeze } from "@/types";
import { FrozenHint } from "./frozen-hint";
import { useFreezeBoard, useFreezeWrite } from "./use-freezes";

const STATES: Record<FreezeState, { label: string; tone: string }> = {
  active: { label: "Active", tone: "bg-red-600 text-white dark:bg-red-700" },
  upcoming: { label: "Upcoming", tone: "bg-status-warning/12 text-status-warning-fg" },
  ended: { label: "Ended", tone: "bg-muted text-muted-foreground" },
};

/** Lift from the Policies page: ends an active freeze now, removes an upcoming one. */
function LiftConfirm({ freeze, onClose }: { freeze: Freeze; onClose: () => void }) {
  const write = useFreezeWrite();
  const router = useRouter();
  const upcoming = freeze.state === "upcoming";
  return (
    <ReviewDialog
      open
      onOpenChange={(open) => { if (!open && !write.isPending) onClose(); }}
      title={upcoming ? `Cancel ${freeze.name}?` : `Lift ${freeze.name}?`}
      description={upcoming ? "Opens a merge request that removes it before it starts; another admin approves it." : "Opens a merge request that ends it now; another admin approves it."}
      onConfirm={() =>
        write.mutate(
          { action: "lift", name: freeze.name, lastCommitId: freeze.last_commit_id },
          { onSuccess: (mr) => { toastMrOpened(mr, router.push, "Freeze MR"); onClose(); } }
        )
      }
      isPending={write.isPending}
      confirmLabel="Open MR"
    >
      {write.error != null && <ProblemList error={write.error} title="The freeze was not lifted" />}
    </ReviewDialog>
  );
}

/** One freeze: its state, why, until when, where, and its Lift while it can be lifted. */
function FreezeRow({ freeze, pending, onLift, held }: {
  freeze: Freeze;
  pending: PendingFreeze | undefined;
  onLift: () => void;
  /** Another network's freeze, shown read-only (ADR-0081): its Lift is held. */
  held: WriteBlock | null;
}) {
  const state = STATES[freeze.state];
  const when = freeze.state === "upcoming" && freeze.started_at ? `${localTime(freeze.started_at)} → ${localTime(freeze.until)}` : `until ${localTime(freeze.until)}`;
  return (
    <li className={cn("flex items-center gap-3 rounded-xl border bg-card px-4 py-3 shadow-sm", freeze.state === "ended" && "opacity-70")} data-testid={`freeze-${freeze.name}`}>
      <Snowflake aria-hidden className={cn("size-4 shrink-0", freeze.state === "active" ? "text-red-600 dark:text-red-400" : "text-muted-foreground")} />
      <div className="grid min-w-0 flex-1 gap-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-medium">{freeze.reason}</span>
          <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", state.tone)}>{state.label}</span>
        </div>
        <p className="truncate text-xs text-muted-foreground">
          {when} · {scopeText(freeze)} ·{" "}
          <Hint hint={`${freeze.name}${freeze.opened_by ? `, opened by ${freeze.opened_by}` : ""}${freeze.approved_at ? `, approved ${localTime(freeze.approved_at)}` : ""}`} label={`About ${freeze.name}`} className="min-h-0 font-mono text-[11px]">
            {freeze.name}
          </Hint>
        </p>
      </div>
      {pending ? (
        <Link href={approvalHref({ repo: "day1", iid: pending.iid })} className="shrink-0 text-xs text-muted-foreground hover:text-foreground">
          {pending.action === "delete" ? "Removal" : "Lift"} waiting for approval
        </Link>
      ) : (
        freeze.state !== "ended" && (
          <FrozenHint freeze={held}>
            <Button size="sm" variant="outline" onClick={onLift} disabled={held !== null} data-testid={`freeze-${freeze.name}-lift`}>
              {freeze.state === "upcoming" ? "Cancel" : "Lift"}
            </Button>
          </FrozenHint>
        )
      )}
    </li>
  );
}

/**
 * The Policies page's Freezes (ADR-0079): every change freeze, active,
 * upcoming and ended, newest end first, and the new ones waiting for their
 * second admin. Nothing when there are none.
 */
export function FreezesSection() {
  const board = useFreezeBoard().data;
  const shown = useShownNetwork();
  const held = shown ? readOnlyBlock(shown) : null;
  const [lifting, setLifting] = useState<Freeze | null>(null);
  const freezes = board?.freezes ?? [];
  const pending = board?.pending ?? [];
  const waiting = pending.filter((p) => p.action === "create" && !freezes.some((f) => f.name === p.name));
  if (freezes.length === 0 && waiting.length === 0) return null;
  return (
    <section className="grid gap-2" aria-label="Freezes" data-testid="freezes-section">
      <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Freezes</h2>
      <ul className="grid gap-2">
        {waiting.map((p) => (
          <li key={p.name} className="flex items-center gap-3 rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
            <Snowflake aria-hidden className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{p.name} · opened by {p.requested_by}</span>
            <Link href={approvalHref({ repo: "day1", iid: p.iid })} className="shrink-0 text-xs hover:text-foreground">Waiting for approval</Link>
          </li>
        ))}
        {freezes.map((f) => (
          <FreezeRow key={f.name} freeze={f} pending={pending.find((p) => p.name === f.name && p.action !== "create")} onLift={() => setLifting(f)} held={held} />
        ))}
      </ul>
      {lifting && <LiftConfirm freeze={lifting} onClose={() => setLifting(null)} />}
    </section>
  );
}
