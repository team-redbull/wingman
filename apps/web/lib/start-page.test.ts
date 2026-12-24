import { describe, expect, it } from "vitest";
import {
  DEFAULT_START_PAGE,
  LANDED_SESSION_KEY,
  START_PAGE_STORAGE_KEY,
  claimLanding,
  firstLanding,
  landingAfterLogin,
  readStartPage,
  startPageChoices,
  startPageOf,
  startWorkspaceOf,
  startWorkspaces,
  workspaceHome,
  writeStartPage,
  type StartPages,
} from "./start-page";

/** The sidebar's pages, without Help's, as `START_PAGES` has them. */
const PAGES: StartPages = {
  customers: [
    { label: "Dashboard", href: "/", section: "Platform" },
    { label: "Clusters", href: "/clusters", section: "Platform" },
    { label: "Approvals", href: "/approvals", section: "Governance" },
  ],
  infrastructure: [
    { label: "Overview", href: "/infrastructure", section: "Infrastructure" },
    { label: "Inventory Management", href: "/inventory", section: "Infrastructure" },
    { label: "Quick Links", href: "/quick-links", section: "Tools" },
  ],
};

/** A Storage stand-in: a map, or one that throws as a blocked storage does. */
function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    items,
  };
}
const blocked = {
  getItem: (): string | null => {
    throw new DOMException("denied", "SecurityError");
  },
  setItem: (): void => {
    throw new DOMException("full", "QuotaExceededError");
  },
};

describe("the workspace, then a page in it", () => {
  it("offers an admin both workspaces, Customers first, and a viewer Customers only", () => {
    expect(startWorkspaces(true).map((w) => w.id)).toEqual(["customers", "infrastructure"]);
    expect(startWorkspaces(false).map((w) => w.id)).toEqual(["customers"]);
  });

  it("finds the workspace a page is in; a page in neither is Customers'", () => {
    expect(startWorkspaceOf("/inventory", PAGES)).toBe("infrastructure");
    expect(startWorkspaceOf("/infrastructure", PAGES)).toBe("infrastructure");
    expect(startWorkspaceOf("/clusters", PAGES)).toBe("customers");
    expect(startWorkspaceOf("/docs", PAGES)).toBe("customers");
  });

  it("starts a workspace on its overview", () => {
    expect(workspaceHome("customers")).toBe(DEFAULT_START_PAGE);
    expect(workspaceHome("infrastructure")).toBe("/infrastructure");
  });

  it("offers one workspace's pages in the sidebar's order, its overview the default", () => {
    expect(startPageChoices(PAGES, "infrastructure")).toEqual([
      { value: "/infrastructure", label: "Overview", description: "Default" },
      { value: "/inventory", label: "Inventory Management" },
      { value: "/quick-links", label: "Quick Links" },
    ]);
    expect(startPageChoices(PAGES, "customers")).toEqual([
      { value: "/", label: "Dashboard", description: "Default" },
      { value: "/clusters", label: "Clusters" },
      { value: "/approvals", label: "Approvals" },
    ]);
  });
});

describe("startPageOf", () => {
  it("is the Dashboard unless a page was chosen", () => {
    expect(startPageOf(null, PAGES, true)).toBe(DEFAULT_START_PAGE);
    expect(DEFAULT_START_PAGE).toBe("/");
  });

  it("is the chosen page while this user may open it", () => {
    expect(startPageOf("/infrastructure", PAGES, true)).toBe("/infrastructure");
    expect(startPageOf("/clusters", PAGES, false)).toBe("/clusters");
  });

  it("falls back to the Dashboard for an Infrastructure page a viewer may not open", () => {
    expect(startPageOf("/inventory", PAGES, false)).toBe("/");
  });

  it("falls back to the Dashboard for a page that is no longer in the sidebar, or never was", () => {
    expect(startPageOf("/segments", PAGES, true)).toBe("/");
    expect(startPageOf("/settings", PAGES, true)).toBe("/");
    expect(startPageOf("javascript:alert(1)", PAGES, true)).toBe("/");
    expect(startPageOf("", PAGES, true)).toBe("/");
  });
});

describe("landingAfterLogin", () => {
  it("goes to the page asked for: a deep link wins over the start page", () => {
    expect(landingAfterLogin("/clusters/ocp4-prod-owl-site1", "/infrastructure")).toBe("/clusters/ocp4-prod-owl-site1");
  });

  it("goes to the start page when no page was asked for, or only the root", () => {
    expect(landingAfterLogin(null, "/infrastructure")).toBe("/infrastructure");
    expect(landingAfterLogin("/", "/infrastructure")).toBe("/infrastructure");
    expect(landingAfterLogin("//elsewhere.example", "/inventory")).toBe("/inventory");
  });

  it("is the Dashboard with no start page chosen", () => {
    expect(landingAfterLogin(null, "/")).toBe("/");
  });
});

describe("firstLanding", () => {
  it("goes on from Wingman's bare root to the start page", () => {
    expect(firstLanding("/", "", "/infrastructure")).toBe("/infrastructure");
  });

  it("stays on any other page, and on a root link with a query", () => {
    expect(firstLanding("/clusters", "", "/infrastructure")).toBeNull();
    expect(firstLanding("/", "?network=network2", "/infrastructure")).toBeNull();
  });

  it("stays when the start page is the Dashboard", () => {
    expect(firstLanding("/", "", "/")).toBeNull();
  });
});

describe("the stored choice", () => {
  it("is written and read back under its key", () => {
    const storage = memoryStorage();
    expect(writeStartPage(storage, "/infrastructure")).toBe(true);
    expect(storage.items.get(START_PAGE_STORAGE_KEY)).toBe("/infrastructure");
    expect(readStartPage(storage)).toBe("/infrastructure");
  });

  it("is none when never chosen or when storage is unavailable, and never throws", () => {
    expect(readStartPage(memoryStorage())).toBeNull();
    expect(readStartPage(undefined)).toBeNull();
    expect(readStartPage(blocked)).toBeNull();
    expect(writeStartPage(undefined, "/clusters")).toBe(false);
    expect(writeStartPage(blocked, "/clusters")).toBe(false);
  });
});

describe("claimLanding", () => {
  it("is true once per tab, then false for every later page", () => {
    const session = memoryStorage();
    expect(claimLanding(session)).toBe(true);
    expect(session.items.get(LANDED_SESSION_KEY)).toBe("1");
    expect(claimLanding(session)).toBe(false);
    expect(claimLanding(session)).toBe(false);
  });

  it("is false in a tab a login already landed", () => {
    expect(claimLanding(memoryStorage({ [LANDED_SESSION_KEY]: "1" }))).toBe(false);
  });

  it("is false when sessionStorage is unavailable, so a tab never goes on and never loops", () => {
    expect(claimLanding(undefined)).toBe(false);
    expect(claimLanding(blocked)).toBe(false);
  });
});
