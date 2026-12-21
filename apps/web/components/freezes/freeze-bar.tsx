"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Clock, Snowflake } from "lucide-react";
import { ProblemList } from "@/components/common/problem-list";
import { ReviewDialog } from "@/components/common/review-dialog";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { approvalHref } from "@/lib/approvals";
import { activeFreezes, localTime, scopeText } from "@/lib/freezes";
import { toastMrOpened } from "@/lib/mr-toast";
import { useIsAdmin } from "@/stores/auth-store";
import { useShownNetwork } from "@/stores/network-store";
import type { Freeze, PendingFreeze } from "@/types";
import { useFreezeBoard, useFreezeWrite } from "./use-freezes";

const day1Approval = (iid: number) => approvalHref({ repo: "day1", iid });

/** Lift: one merge request ending the freeze now (or removing one not started); a second admin approves it. */
function LiftDialog({ freeze, onClose }: { freeze: Freeze; onClose: () => void }) {
  const write = useFreezeWrite();
  const router = useRouter();
  return (
    <ReviewDialog
      open
      onOpenChange={(open) => { if (!open && !write.isPending) onClose(); }}
      title={`Lift ${freeze.name}?`}
      description="Opens a merge request that ends it now. Changes are refused until another admin approves it."
      onConfirm={() =>
        write.mutate(
          { action: "lift", name: freeze.name, lastCommitId: freeze.last_commit_id },
          { onSuccess: (mr) => { toastMrOpened(mr, router.push, "Lift MR"); onClose(); } }
        )
      }
      isPending={write.isPending}
      confirmLabel="Open MR"
    >
      {write.error != null && <ProblemList error={write.error} title="The freeze was not lifted" />}
    </ReviewDialog>
  );
}

/** Who opened it, when it was approved, and when it holds: the bar's hint. */
function Details({ freeze, more }: { freeze: Freeze; more: number }) {
  return (
    <span className="grid gap-0.5">
      <span className="font-medium">{freeze.reason}</span>
      <span>From {freeze.started_at ? localTime(freeze.started_at) : "its approval"} until {localTime(freeze.until)}</span>
      <span>Scope: {scopeText(freeze)}</span>
      {freeze.opened_by && <span>Opened by {freeze.opened_by}</span>}
      {freeze.approved_at && <span>Approved {localTime(freeze.approved_at)}</span>}
      {more > 0 && <span>{more} more freeze{more > 1 ? "s" : ""} active: the Policies page lists them</span>}
    </span>
  );
}

/** The solid red line every page shows while a freeze is active, for everyone. */
function RedBar({ freeze, more, lift }: { freeze: Freeze; more: number; lift: PendingFreeze | null | "can" }) {
  const [lifting, setLifting] = useState(false);
  return (
    <div
      role="status"
      data-testid="freeze-bar"
      className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md bg-red-600 px-3 text-sm text-white shadow-sm motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200 dark:bg-red-700"
    >
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger render={<span className="flex min-w-0 flex-1 items-center gap-2 outline-none" tabIndex={0} data-testid="freeze-bar-text" />}>
            <Snowflake aria-hidden className="size-4 shrink-0" />
            <span className="truncate">
              <span className="font-medium">Changes frozen until {localTime(freeze.until)}</span>
              <span className="hidden md:inline"> · {freeze.reason} · {scopeText(freeze)}</span>
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="max-w-sm text-left leading-relaxed">
            <Details freeze={freeze} more={more} />
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
      {lift === "can" && (
        <button
          type="button"
          onClick={() => setLifting(true)}
          data-testid="freeze-lift"
          className="h-6 shrink-0 rounded px-2 text-xs font-medium text-white ring-1 ring-white/50 transition-[background-color,transform] duration-150 ease-out hover:bg-white/15 active:scale-[0.97]"
        >
          Lift
        </button>
      )}
      {lift && lift !== "can" && (
        <Link href={day1Approval(lift.iid)} data-testid="freeze-lift-pending" className="shrink-0 text-xs text-white/85 underline-offset-2 hover:underline">
          Lift waiting for approval
        </Link>
      )}
      {lifting && <LiftDialog freeze={freeze} onClose={() => setLifting(false)} />}
    </div>
  );
}

/**
 * The top bar's middle (ADR-0079): the red bar while a freeze is active, for
 * everyone; for an admin, a quiet line while a new freeze waits for its
 * second admin; else empty. It fills the space the bar left empty, so
 * nothing on the page moves.
 */
export function FreezeBar() {
  const board = useFreezeBoard().data;
  const admin = useIsAdmin();
  const shown = useShownNetwork();
  // Another network's freezes are shown as they are, never lifted from here (ADR-0081)
  const isAdmin = admin && shown === null;
  const active = activeFreezes(board);
  const pending = board?.pending ?? [];
  const [first] = active;
  if (first) {
    const lifting = pending.find((p) => p.name === first.name && p.action !== "create") ?? null;
    return <RedBar freeze={first} more={active.length - 1} lift={isAdmin ? (lifting ?? "can") : null} />;
  }
  const waiting = pending.find((p) => p.action === "create");
  if (isAdmin && waiting) {
    return (
      <div className="flex min-w-0 flex-1 items-center">
        <Link href={day1Approval(waiting.iid)} data-testid="freeze-waiting" className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
          <Clock aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">Freeze waiting for approval</span>
        </Link>
      </div>
    );
  }
  return <div className="flex-1" />;
}
