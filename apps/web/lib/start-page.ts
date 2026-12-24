/**
 * The start page (ADR-0067's 2026-12-24 amendment): where a login lands, and
 * where a browser tab opened at Wingman's address goes on to, chosen in
 * Settings and kept in this browser (localStorage, like the theme). Settings
 * asks twice: the workspace (an admin's; a viewer has only Customers), then a
 * page in it, its overview unless another is chosen. The Customers Dashboard
 * unless chosen. A link to a page still opens that
 * page, and the start page is applied once per tab, so the Dashboard opened
 * from the app stays the Dashboard.
 */

import type { PageLink } from "@/lib/command-search/items";
import { safeRedirect } from "@/lib/safe-redirect";
import { WORKSPACES, type Workspace, type WorkspaceId } from "@/lib/workspaces";

/** The localStorage key of the choice. */
export const START_PAGE_STORAGE_KEY = "wingman-start-page";
/** The sessionStorage key a tab carries once it has landed: by a login, or on its first page. */
export const LANDED_SESSION_KEY = "wingman-landed";
/** Where Wingman starts unless another page is chosen: the Customers Dashboard, Wingman's root. */
export const DEFAULT_START_PAGE = "/";

/** Each workspace's pages a start page may be: the sidebar's, without Help's. */
export type StartPages = Readonly<Record<WorkspaceId, readonly PageLink[]>>;

/** One page Settings offers in a workspace. */
export interface StartPageOption {
  /** The page's path: what is stored. */
  value: string;
  label: string;
  /** "Default" on the workspace's overview, the page chosen with the workspace. */
  description?: string;
}

/** The workspaces this user may start in: Customers for everyone, Infrastructure for an admin. */
export const startWorkspaces = (admin: boolean): Workspace[] =>
  WORKSPACES.filter((workspace) => admin || workspace.id === "customers");

/** The workspace a start page is in: the one whose pages hold it, else Customers. */
export function startWorkspaceOf(href: string, pages: StartPages): WorkspaceId {
  return WORKSPACES.find((workspace) => pages[workspace.id].some((page) => page.href === href))?.id ?? "customers";
}

/** A workspace's overview: its home, what choosing the workspace picks. */
export function workspaceHome(workspace: WorkspaceId): string {
  return WORKSPACES.find((w) => w.id === workspace)?.href ?? DEFAULT_START_PAGE;
}

/** The pages Settings offers in one workspace, in its sidebar's order, its overview marked the default. */
export function startPageChoices(pages: StartPages, workspace: WorkspaceId): StartPageOption[] {
  const home = workspaceHome(workspace);
  return pages[workspace].map((page) => ({
    value: page.href,
    label: page.label,
    ...(page.href === home ? { description: "Default" } : {}),
  }));
}

/** The page this user starts on: the stored one while it is a page they may open, else the Dashboard. */
export function startPageOf(stored: string | null, pages: StartPages, admin: boolean): string {
  if (stored === null) return DEFAULT_START_PAGE;
  const allowed = startWorkspaces(admin).some((workspace) => pages[workspace.id].some((page) => page.href === stored));
  return allowed ? stored : DEFAULT_START_PAGE;
}

/** Where a login goes: the page asked for (`?redirect=`); without one, or when it is only the root, the start page. */
export function landingAfterLogin(redirect: string | null, start: string): string {
  const target = safeRedirect(redirect);
  return target === DEFAULT_START_PAGE ? start : target;
}

/**
 * Where a tab's first page goes on to: the start page when the tab opened at
 * Wingman's bare root (`/`, nothing after it); `null` to stay. A link with a
 * query (`/?network=network2`) opens what it says.
 */
export function firstLanding(pathname: string, search: string, start: string): string | null {
  return pathname === DEFAULT_START_PAGE && search === "" && start !== DEFAULT_START_PAGE ? start : null;
}

/** The stored choice; `null` when none was made or storage is unavailable. */
export function readStartPage(storage: Pick<Storage, "getItem"> | undefined): string | null {
  try {
    return storage?.getItem(START_PAGE_STORAGE_KEY) ?? null;
  } catch {
    return null;
  }
}

/** Keeps the choice for the next visit; false when storage is unavailable. */
export function writeStartPage(storage: Pick<Storage, "setItem"> | undefined, href: string): boolean {
  try {
    if (!storage) return false;
    storage.setItem(START_PAGE_STORAGE_KEY, href);
    return true;
  } catch {
    return false;
  }
}

/**
 * True the first time a tab asks, which marks it as landed; false ever after
 * in that tab (a reload, a click), and when sessionStorage is unavailable:
 * then the tab never goes on, so it can never loop.
 */
export function claimLanding(session: Pick<Storage, "getItem" | "setItem"> | undefined): boolean {
  try {
    if (!session || session.getItem(LANDED_SESSION_KEY) !== null) return false;
    session.setItem(LANDED_SESSION_KEY, "1");
    return true;
  } catch {
    return false;
  }
}
