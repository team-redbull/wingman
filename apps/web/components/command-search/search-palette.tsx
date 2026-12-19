"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { Search } from "lucide-react";
import { openFreezeDialog } from "@/components/freezes/freeze-button";
import type { SearchItem } from "@/lib/command-search/items";
import { searchResults } from "@/lib/command-search/rank";
import { readRecent, rememberRecent } from "@/lib/command-search/recent";
import { optionId, ResultList } from "./result-list";
import { useSearchItems } from "./use-search-items";

const browserStorage = (): Storage | undefined => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

const KBD = "rounded border border-border bg-muted px-1 font-sans text-[10px] leading-4 text-muted-foreground";

/** The keys, a read on its way, a read that failed: one quiet line. */
function Footer({ loading, failed }: { loading: boolean; failed: string[] }) {
  return (
    <div className="flex items-center gap-3 border-t border-border px-3 py-2 text-[11px] text-muted-foreground">
      <span className="min-w-0 flex-1 truncate" data-testid="search-status">
        {failed.length > 0 ? `No answer for ${failed.join(", ")}` : loading ? "Loading…" : ""}
      </span>
      <span className="hidden items-center gap-1 sm:flex"><kbd className={KBD}>↑</kbd><kbd className={KBD}>↓</kbd> move</span>
      <span className="hidden items-center gap-1 sm:flex"><kbd className={KBD}>↵</kbd> open</span>
      <span className="flex items-center gap-1"><kbd className={KBD}>esc</kbd> close</span>
    </div>
  );
}

/**
 * The open palette: what is typed, the grouped results and the highlighted
 * row. Mounted per opening, so each starts empty, with Recent on top.
 */
function PaletteBody({ admin, inputRef, close }: {
  admin: boolean;
  inputRef: React.RefObject<HTMLInputElement | null>;
  close: (then?: () => void) => void;
}) {
  const router = useRouter();
  const list = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [recent] = useState(() => readRecent(browserStorage()));
  const { items, loading, failed } = useSearchItems(admin);
  const groups = useMemo(() => searchResults(items, query, recent), [items, query, recent]);
  const listed = useMemo(() => groups.flatMap((group) => group.items), [groups]);
  const at = Math.min(active, Math.max(0, listed.length - 1));

  useEffect(() => {
    document.getElementById(optionId(list, at))?.scrollIntoView({ block: "nearest" });
  }, [list, at]);

  const choose = (item: SearchItem | undefined) => {
    if (!item || item.disabled) return;
    rememberRecent(browserStorage(), item.id);
    if (item.action === "freeze-changes") close(openFreezeDialog);
    else if (item.href) {
      close();
      router.push(item.href);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const count = listed.length;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (count > 0) setActive((at + (event.key === "ArrowDown" ? 1 : count - 1)) % count);
    } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      choose(listed[at]);
    }
  };

  return (
    <>
      <div className="flex items-center gap-2.5 border-b border-border px-3">
        <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <input
          ref={inputRef}
          value={query}
          onChange={(event) => { setQuery(event.target.value); setActive(0); }}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-expanded
          aria-controls={list}
          aria-autocomplete="list"
          aria-activedescendant={listed.length > 0 ? optionId(list, at) : undefined}
          aria-label="Search"
          placeholder="Search clusters, flavors, add-ons, MRs, pages"
          autoComplete="off"
          spellCheck={false}
          data-testid="search-input"
          className="h-12 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
        />
      </div>
      {listed.length > 0 ? (
        <ResultList id={list} groups={groups} active={at} onPoint={setActive} onChoose={choose} />
      ) : (
        <div id={list} role="listbox" aria-label="Results" className="px-3 py-8 text-center text-sm text-muted-foreground" data-testid="search-empty">
          {loading ? "Loading…" : `No match for “${query.trim()}”`}
        </div>
      )}
      <Footer loading={loading && listed.length > 0} failed={failed} />
    </>
  );
}

/**
 * Search (ADR-0080): a modal dialog, centred high, that opens with no
 * animation (a keyboard's action, many times a day). Base UI's dialog traps
 * the focus, closes on Esc or a click outside, and gives the focus back.
 */
export function SearchPalette({ open, onOpenChange, admin }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  admin: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  // What to run once closed: the Freeze changes dialog opens after this one has let the focus go
  const then = useRef<(() => void) | null>(null);
  const close = (next?: () => void) => {
    then.current = next ?? null;
    onOpenChange(false);
  };
  const closed = (isOpen: boolean) => {
    if (isOpen || !then.current) return;
    const next = then.current;
    then.current = null;
    next();
  };

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => onOpenChange(next)} onOpenChangeComplete={closed}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop className="fixed inset-0 z-50 bg-black/40" />
        <DialogPrimitive.Popup
          initialFocus={inputRef}
          data-testid="search-palette"
          className="fixed top-[12vh] left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 flex-col overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-2xl ring-1 ring-foreground/10 outline-none"
        >
          <DialogPrimitive.Title className="sr-only">Search</DialogPrimitive.Title>
          <PaletteBody admin={admin} inputRef={inputRef} close={close} />
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
