"use client";

import { useState } from "react";
import { Snowflake } from "lucide-react";
import { useIsAdmin } from "@/stores/auth-store";
import { FreezeDialog } from "./freeze-dialog";

/** An admin's red Freeze changes in the top bar (ADR-0079); an icon alone on a phone. */
export function FreezeButton() {
  const isAdmin = useIsAdmin();
  const [open, setOpen] = useState(false);
  if (!isAdmin) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Freeze changes"
        data-testid="freeze-button"
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-red-600 px-2.5 text-sm font-medium text-white transition-[background-color,transform] duration-150 ease-out hover:bg-red-700 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600/50 dark:bg-red-700 dark:hover:bg-red-600"
      >
        <Snowflake aria-hidden className="size-4" />
        <span className="hidden sm:inline">Freeze changes</span>
      </button>
      {open && <FreezeDialog onClose={() => setOpen(false)} />}
    </>
  );
}
