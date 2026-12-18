"use client";

import { PRESS, TIP } from "@/components/clusters/edit-nodepools/styles";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * A quiet icon button whose name is its tooltip: a row's Edit, Remove or
 * Delete, each opening a merge request's dialog. `danger` turns it red on
 * hover; it scales on press like the Nodepools view's controls.
 */
export function IconAction({ label, onClick, testId, danger = false, children }: {
  label: string;
  onClick: () => void;
  testId: string;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        type="button"
        aria-label={label}
        onClick={onClick}
        data-testid={testId}
        className={cn(
          "flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted pointer-coarse:size-10",
          danger ? "hover:text-status-error-fg" : "hover:text-foreground",
          PRESS
        )}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent className={TIP}>{label}</TooltipContent>
    </Tooltip>
  );
}
