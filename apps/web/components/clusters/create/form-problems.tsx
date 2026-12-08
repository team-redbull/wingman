"use client";

import type { Ref } from "react";
import { RotateCcw } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { ProblemList } from "@/components/common/problem-list";
import { cn } from "@/lib/utils";
import { placedSummary, type FormError } from "./model";

/** Above the buttons: the form's own checks, or a failed preview or create with what to do next. */
export function FormProblems({ formError, errorRef, onReloadSpecs }: {
  formError: FormError; errorRef: Ref<HTMLDivElement>; onReloadSpecs: () => void;
}) {
  return (
    <div ref={errorRef} className="space-y-2 scroll-mt-24" data-testid="form-problems">
      {formError.kind === "form" ? (
        <ProblemList lines={formError.lines} title="Some fields need attention" />
      ) : formError.placed ? (
        // Day1's problems about a field are shown there; the rest are listed here
        <ProblemList error={formError.error} title={formError.title} lines={placedSummary(formError.placed)} />
      ) : (
        <ProblemList error={formError.error} title={formError.title} />
      )}
      {formError.kind === "server" && (formError.hint || formError.reloadSpec) && (
        <div className="flex items-center justify-between gap-3 px-1">
          {formError.hint && <p className="text-xs text-muted-foreground">{formError.hint}</p>}
          {formError.reloadSpec && (
            <button type="button" onClick={onReloadSpecs} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "shrink-0")}>
              <RotateCcw className="h-3.5 w-3.5 mr-1.5" />Reload flavors
            </button>
          )}
        </div>
      )}
    </div>
  );
}
