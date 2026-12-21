"use client";

import Link from "next/link";
import { ArrowLeft, Trash2, Edit2 } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { FrozenHint, FrozenLink } from "@/components/freezes/frozen-hint";
import { frozenHint, type WriteBlock } from "@/lib/freezes";
import { ImportButton } from "./actions";

/** The header's Delete: refused while clusters follow the flavor, with the reason on hover and for screen readers. */
function DeleteButton({ blocked, pending, onClick }: { blocked: string | null; pending: boolean; onClick: () => void }) {
  const button = (
    <button
      className={buttonVariants({ variant: "destructive", size: "sm" })}
      onClick={onClick}
      disabled={pending || !!blocked}
      aria-describedby={blocked ? "flavor-delete-blocked" : undefined}
    >
      <Trash2 className="h-3.5 w-3.5 mr-1.5" />Delete
    </button>
  );
  if (!blocked) return button;
  return (
    <>
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger render={<span className="inline-flex" tabIndex={0} />}>{button}</TooltipTrigger>
          <TooltipContent className="max-w-xs">{blocked}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
      <span id="flavor-delete-blocked" className="sr-only">{blocked}</span>
    </>
  );
}

/** An admin's actions on the flavor: Edit and Add existing clusters once it loads, Delete even when it does not. */
export interface FlavorActions {
  /** The flavor loaded, so it can be edited. */
  canEdit: boolean;
  onImport: (() => void) | null;
  /** Why Delete is off (`deleteBlockedReason`), or `null`. */
  deleteBlocked: string | null;
  deletePending: boolean;
  onDelete: () => void;
  /** Every write held: another network's copy is shown read-only (ADR-0081); `null` otherwise. */
  held: WriteBlock | null;
}

export interface FlavorHeaderProps {
  specName: string;
  description: string | undefined;
  /** `null` for a viewer, and while the flavor loads. */
  actions: FlavorActions | null;
}

export function FlavorHeader({ specName, description, actions }: FlavorHeaderProps) {
  return (
    <div className="flex items-center gap-3 flex-wrap">
      <Link href="/specs" className={buttonVariants({ variant: "ghost", size: "icon" })} aria-label="All flavors">
        <ArrowLeft className="h-4 w-4" />
      </Link>
      <div className="flex-1 min-w-0">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Flavor</p>
        <h1
          className="text-2xl font-bold tracking-tight break-all"
          style={{ fontFamily: "var(--font-heading, var(--font-sans))" }}
        >
          {specName}
        </h1>
        {description && <p className="text-sm text-muted-foreground mt-0.5">{description}</p>}
      </div>
      {actions && (
        <div className="flex items-center gap-2 shrink-0">
          {actions.onImport && (
            <FrozenHint freeze={actions.held}>
              <ImportButton onClick={actions.onImport} disabled={actions.held !== null} />
            </FrozenHint>
          )}
          {actions.canEdit && (
            <FrozenLink
              freeze={actions.held}
              href={`/specs/${encodeURIComponent(specName)}/edit`}
              className={buttonVariants({ variant: "outline", size: "sm" })}
              testId="flavor-edit"
            >
              <Edit2 className="h-3.5 w-3.5 mr-1.5" />Edit
            </FrozenLink>
          )}
          <DeleteButton
            blocked={actions.held ? frozenHint(actions.held) : actions.deleteBlocked}
            pending={actions.deletePending}
            onClick={actions.onDelete}
          />
        </div>
      )}
    </div>
  );
}
