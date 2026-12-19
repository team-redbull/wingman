"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Search } from "lucide-react";
import { useMounted } from "@/hooks/use-mounted";
import { isSearchShortcut, isSlashShortcut, searchKeyShortcuts, searchShortcutHint } from "@/lib/command-search/keys";
import { isApplePlatform } from "@/lib/keyboard";
import { useIsAdmin } from "@/stores/auth-store";
import { SearchPalette } from "./search-palette";

const noSubscription = () => () => {};

/** Whether this browser runs on Apple's platform; `null` in the server's render, where it is unknown. */
const useApple = (): boolean | null =>
  useSyncExternalStore(noSubscription, () => isApplePlatform(navigator), () => null);

/** Another modal is open (a form's dialog or sheet): the keys leave it alone. */
const anotherModalOpen = () =>
  document.querySelector('[data-slot="dialog-content"], [data-slot="sheet-content"]') !== null;

/**
 * The keys that open Search, from anywhere: Ctrl+K (⌘K on a Mac) always, a
 * field included, and again to close; `/` outside a field. Ctrl+K is taken
 * in the capture phase, before any field's own handler, and from the
 * browser: on Chrome for Windows it would otherwise search the address bar.
 */
function useSearchKeys(open: boolean, setOpen: (update: (open: boolean) => boolean) => void) {
  useEffect(() => {
    const onChord = (event: KeyboardEvent) => {
      if (!isSearchShortcut(event, isApplePlatform(navigator))) return;
      if (!open && anotherModalOpen()) return;
      event.preventDefault();
      if (!event.repeat) setOpen((was) => !was);
    };
    const onSlash = (event: KeyboardEvent) => {
      if (open || !isSlashShortcut(event) || anotherModalOpen()) return;
      event.preventDefault();
      setOpen(() => true);
    };
    window.addEventListener("keydown", onChord, true);
    window.addEventListener("keydown", onSlash);
    return () => {
      window.removeEventListener("keydown", onChord, true);
      window.removeEventListener("keydown", onSlash);
    };
  }, [open, setOpen]);
}

/**
 * The top bar's Search (ADR-0080): a field-like button with the platform's
 * key (`Ctrl K` on Windows and Linux, `⌘K` on a Mac, shown once the browser
 * says which), an icon alone on a phone, and the palette it opens.
 */
export function CommandSearch() {
  const [open, setOpen] = useState(false);
  const apple = useApple();
  const isAdmin = useIsAdmin();
  // The signed-in user is known in the browser only: an admin's items once mounted (as the sidebar's)
  const admin = useMounted() && isAdmin;
  useSearchKeys(open, setOpen);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Search"
        aria-keyshortcuts={apple === null ? undefined : searchKeyShortcuts(apple)}
        aria-haspopup="dialog"
        data-testid="search-button"
        className="inline-flex h-8 shrink-0 items-center gap-2 rounded-lg border border-border bg-muted/40 px-2 text-sm text-muted-foreground transition-[background-color,color,transform] duration-150 ease-out hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none active:scale-[0.97] md:w-52 md:px-2.5"
      >
        <Search aria-hidden className="size-4 shrink-0" />
        <span className="hidden md:inline">Search…</span>
        {apple !== null && (
          <kbd data-testid="search-shortcut" className="ml-auto hidden rounded border border-border bg-background px-1.5 font-sans text-[11px] leading-5 text-muted-foreground md:inline">
            {searchShortcutHint(apple)}
          </kbd>
        )}
      </button>
      <SearchPalette open={open} onOpenChange={setOpen} admin={admin} />
    </>
  );
}
