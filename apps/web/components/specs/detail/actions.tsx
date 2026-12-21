"use client";

import { Import } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { EmptyStateLink } from "@/components/common/empty-state";

/** Add existing clusters to the flavor: opens the import sheet. */
export function ImportButton({ onClick, disabled = false }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={buttonVariants({ variant: "outline", size: "sm" })}>
      <Import className="h-3.5 w-3.5 mr-1.5" />Add existing clusters
    </button>
  );
}

/** An admin's way out of an empty Clusters or Drift tab: a new cluster, or existing ones once the flavor loads. */
export function FollowActions({ onImport }: { onImport: (() => void) | null }) {
  return (
    <>
      <EmptyStateLink href="/clusters/new">New cluster</EmptyStateLink>
      {onImport && <ImportButton onClick={onImport} />}
    </>
  );
}
