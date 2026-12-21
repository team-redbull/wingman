"use client";

import { useEffect, useState } from "react";
import { Snowflake } from "lucide-react";
import { readOnlyBlock } from "@/lib/freezes";
import { useIsAdmin } from "@/stores/auth-store";
import { useShownNetwork } from "@/stores/network-store";
import { FreezeDialog } from "./freeze-dialog";
import { FrozenHint } from "./frozen-hint";

const OPEN_EVENT = "wingman:freeze-changes";

/** Open the red button's dialog from elsewhere: Search's Freeze changes (ADR-0080). An admin's only. */
export function openFreezeDialog() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

/**
 * An admin's red Freeze changes in the top bar (ADR-0079); an icon alone on a
 * phone. While another network is shown it is held, read-only (ADR-0081).
 */
export function FreezeButton() {
  const isAdmin = useIsAdmin();
  const shown = useShownNetwork();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_EVENT, show);
    return () => window.removeEventListener(OPEN_EVENT, show);
  }, []);
  if (!isAdmin) return null;
  return (
    <FrozenHint freeze={shown ? readOnlyBlock(shown) : null} testId="freeze-button-held">
      <button
        type="button"
        disabled={shown !== null}
        onClick={() => setOpen(true)}
        aria-label="Freeze changes"
        data-testid="freeze-button"
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-red-600 px-2.5 text-sm font-medium text-white transition-[background-color,transform] duration-150 ease-out hover:bg-red-700 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600/50 disabled:pointer-events-none disabled:opacity-50 dark:bg-red-700 dark:hover:bg-red-600"
      >
        <Snowflake aria-hidden className="size-4" />
        <span className="hidden sm:inline">Freeze changes</span>
      </button>
      {open && shown === null && <FreezeDialog onClose={() => setOpen(false)} />}
    </FrozenHint>
  );
}
