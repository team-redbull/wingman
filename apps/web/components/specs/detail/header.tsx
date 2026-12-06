"use client";

import Link from "next/link";
import { ArrowLeft, Trash2, Edit2 } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { SpecDetail } from "@/types";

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

export interface FlavorHeaderProps {
  specName: string;
  spec: SpecDetail | undefined;
  /** An admin's actions, once the flavor loaded or failed to parse (it can still be deleted). */
  showActions: boolean;
  importAction: React.ReactNode;
  deleteBlocked: string | null;
  deletePending: boolean;
  onDelete: () => void;
}

export function FlavorHeader({ specName, spec, showActions, importAction, deleteBlocked, deletePending, onDelete }: FlavorHeaderProps) {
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
        {spec?.metadata.description && (
          <p className="text-sm text-muted-foreground mt-0.5">{spec.metadata.description}</p>
        )}
      </div>
      {showActions && (
        <div className="flex items-center gap-2 shrink-0">
          {importAction}
          {spec && (
            <Link
              href={`/specs/${encodeURIComponent(specName)}/edit`}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <Edit2 className="h-3.5 w-3.5 mr-1.5" />Edit
            </Link>
          )}
          <DeleteButton
            blocked={deleteBlocked}
            pending={deletePending}
            onClick={onDelete}
          />
        </div>
      )}
    </div>
  );
}
