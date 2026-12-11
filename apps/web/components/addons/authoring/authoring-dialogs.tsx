"use client";

import type { AuthoringCall } from "@/lib/api/day2";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { WriteError } from "@/components/addons/file-preview";
import { ReadOnlyNote } from "@/components/addons/team-access";
import type { AuthoringChange } from "@/types/day2";
import { AuthoringReview } from "./authoring-review";
import { useAuthoringWrite } from "./use-authoring-write";

/**
 * An authoring write from a dialog: the form, then its plan for review, then
 * the MR (`useAuthoringWrite`). What was reviewed is what is sent.
 */
export function AuthoringDialogs<B extends object>({
  open,
  onOpenChange,
  title,
  description,
  children,
  blocker,
  readOnlyReason,
  body,
  call,
  confirmLabel = "Confirm — Create MR",
  wide = false,
  onOpened,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  /** The form's fields. */
  children: React.ReactNode;
  /** Why the form cannot be previewed yet, or `null`. */
  blocker: string | null;
  /** The team is read-only: the form shows why and cannot be sent. */
  readOnlyReason?: string | null;
  /** The request body, built when Preview is pressed. */
  body: () => B;
  call: AuthoringCall<B>;
  confirmLabel?: string;
  /** A wider form (a values editor with its previews). */
  wide?: boolean;
  onOpened: (change: AuthoringChange) => void;
}) {
  const write = useAuthoringWrite<B>({
    call,
    onOpened: (change) => {
      onOpened(change);
      onOpenChange(false);
    },
  });
  const blocked = readOnlyReason ? "This team is read-only in Wingman" : blocker;

  return (
    <>
      <Dialog
        open={open && !write.reviewing}
        onOpenChange={(next) => {
          if (!next) {
            write.clearPreviewError();
            onOpenChange(false);
          }
        }}
      >
        <DialogContent className={cn("max-h-[92vh] w-[95vw] overflow-y-auto", wide ? "sm:max-w-5xl" : "sm:max-w-3xl")}>
          <DialogHeader>
            <DialogTitle className="break-words pr-8">{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {readOnlyReason && <ReadOnlyNote reason={readOnlyReason} />}
          <div className="space-y-4">{children}</div>
          <WriteError error={write.previewError} />
          <DialogFooter>
            <button type="button" onClick={() => onOpenChange(false)} className={buttonVariants({ variant: "outline" })}>
              Cancel
            </button>
            <button
              type="button"
              onClick={() => write.preview(body())}
              disabled={Boolean(blocked) || write.previewing}
              title={blocked ?? undefined}
              className={buttonVariants()}
            >
              {write.previewing ? "Checking…" : "Preview changes"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {open && <AuthoringReview write={write} title={title} confirmLabel={confirmLabel} />}
    </>
  );
}
