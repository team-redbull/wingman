"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  START_PAGE_STORAGE_KEY, claimLanding, firstLanding, landingAfterLogin, readStartPage, startPageOf, writeStartPage,
} from "@/lib/start-page";
import { useAuthStore } from "@/stores/auth-store";
import { START_PAGES } from "./sidebar-nav";

/** Fired on this page when the start page is chosen; another tab's choice comes as a `storage` event. */
const CHANGE_EVENT = "wingman:start-page";

const localStore = (): Storage | undefined => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

const sessionStore = (): Storage | undefined => {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
};

function subscribe(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === START_PAGE_STORAGE_KEY || event.key === null) onChange();
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * The start page as stored in this browser and its setter, for Settings:
 * `null` when none was chosen, and during the server render and the
 * hydration pass (the choice is only known in the browser).
 */
export function useStoredStartPage(): [string | null, (href: string) => void] {
  const stored = useSyncExternalStore(subscribe, () => readStartPage(localStore()), () => null);
  const choose = useCallback((href: string) => {
    writeStartPage(localStore(), href);
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, []);
  return [stored, choose];
}

/** This user's start page: the stored one while they may open it, else the Dashboard. */
const startPageFor = (admin: boolean) => startPageOf(readStartPage(localStore()), START_PAGES, admin);

/**
 * Where a login goes (the OAuth callback, a dev login, a signed-in visit to
 * /login): the page asked for, else the start page. The login is the tab's
 * landing, so the page it opens never goes on to the start page again.
 */
export function loginLanding(redirect: string | null, admin: boolean): string {
  claimLanding(sessionStore());
  return landingAfterLogin(redirect, startPageFor(admin));
}

/**
 * The shell's: a tab whose first page is Wingman's bare root goes on to the
 * start page, once, without a history entry. Every other first page, and
 * every page after it (a click on Dashboard, the Customers switch, a reload),
 * stays. Decided once the signed-in user is read from storage, since the
 * choice an admin may make a viewer may not.
 */
export function useStartPageLanding(): void {
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    const land = () => {
      const user = useAuthStore.getState().user;
      if (!user || !claimLanding(sessionStore())) return;
      const next = firstLanding(pathname, window.location.search, startPageFor(user.role === "admin"));
      if (next !== null) router.replace(next);
    };
    if (useAuthStore.persist.hasHydrated()) land();
    else return useAuthStore.persist.onFinishHydration(land);
  }, [pathname, router]);
}
