/**
 * The start page (mocked; ADR-0067's 2026-12-24 amendment): chosen in
 * Settings, the workspace and then a page in it (its overview unless
 * another), and kept in this browser; it is where a login lands and where a
 * tab opened at Wingman's address goes on to, once. A link to a page still
 * opens that page; a page the user may not open falls back to the
 * Dashboard; the Dashboard opened from the app stays the Dashboard.
 */

import { test, expect, type Page, type Route } from "@playwright/test";
import { injectAdminAuth, json, mockDashboardApis } from "../fixtures/api-handlers";

type Role = "admin" | "viewer";

const USERS: Record<Role, { username: string; groups: string[]; uid: string; full_name: string; role: Role }> = {
  admin: { username: "alice", groups: ["wingman-dev-admins"], uid: "dev-alice", full_name: "Dev User (alice)", role: "admin" },
  viewer: { username: "vera", groups: ["wingman-viewers"], uid: "dev-vera", full_name: "Dev User (vera)", role: "viewer" },
};

const sidebar = (page: Page) => page.locator("[data-desktop-sidebar]").getByRole("navigation", { name: "Main" });
const startPage = (page: Page) => page.getByRole("combobox", { name: "Start page" });
const startIn = (page: Page) => page.getByRole("group", { name: "Start in" });
const stored = (page: Page) => page.evaluate(() => localStorage.getItem("wingman-start-page"));
const path = (page: Page) => new URL(page.url()).pathname;

/** Every read the pages here make, and a dev login that answers as `role` (a signed-out browser). */
async function signedOut(page: Page, role: Role = "admin") {
  await mockDashboardApis(page);
  await page.route("**/api/day1/build", (r: Route) => json(r, { version: "3.93.0", commit: "unknown" }));
  await page.route("**/api/day2/build", (r: Route) => json(r, { version: "3.93.0", commit: "unknown" }));
  await page.route("**/api/auth/config", (r: Route) => json(r, { authorize_url: "", dev_auth_enabled: true }));
  await page.route("**/api/auth/dev-login", (r: Route) =>
    json(r, { access_token: "fake-e2e-token", token_type: "bearer", user: USERS[role] })
  );
}

/** A start page this browser chose before (localStorage, every load). */
async function chosen(page: Page, href: string) {
  await page.addInitScript((value: string) => localStorage.setItem("wingman-start-page", value), href);
}

async function devLogin(page: Page, role: Role = "admin") {
  await page.getByLabel("Username").fill(USERS[role].username);
  await page.getByLabel("Dev login secret").fill("test-dev-secret-never-real-000001");
  await page.getByRole("combobox", { name: "Role" }).click();
  await page.getByRole("option", { name: role === "admin" ? "Admin" : "Viewer" }).click();
  await page.getByRole("button", { name: "Sign in" }).click();
}

/**
 * Signed in before this tab opened: the session cookie is there for the very
 * first request (`injectAdminAuth` sets it once a page runs, so its first
 * request would go through /login, a login of its own).
 */
async function signedIn(page: Page, baseURL: string | undefined): Promise<string[]> {
  await injectAdminAuth(page);
  await mockDashboardApis(page);
  await page.context().addCookies([{ name: "wingman-token", value: "fake-e2e-token", url: baseURL ?? "http://localhost:3000" }]);
  const visited: string[] = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) visited.push(new URL(frame.url()).pathname);
  });
  return visited;
}

/** The page stays where it is: nothing navigates on after it settled. */
async function staysOn(page: Page, pathname: string) {
  await page.waitForTimeout(1_000);
  expect(path(page)).toBe(pathname);
}

test.describe("The start page", () => {
  test("an admin picks Infrastructure, then one of its pages, in Settings, and the next login lands there", async ({ page }) => {
    await signedOut(page);
    await page.goto("/login");
    await page.waitForLoadState("domcontentloaded");
    await devLogin(page);
    // Never chosen: the Dashboard
    await page.waitForURL((url) => url.pathname === "/");
    await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible();

    await sidebar(page).getByRole("link", { name: "Settings" }).click();
    await expect(startIn(page).getByRole("button", { name: "Customers" })).toHaveAttribute("aria-pressed", "true");
    await expect(startPage(page)).toContainText("Dashboard");
    await startPage(page).click();
    // The workspace's pages only, the overview the default; Help's pages are not offered
    await expect(page.getByRole("option")).toHaveText([/^Dashboard\s*Default$/, "Clusters", "Flavors", "Addons", "Approvals", "Audit", "Lints"]);
    await page.keyboard.press("Escape");

    // The workspace starts on its overview, kept at once, no Save
    await startIn(page).getByRole("button", { name: "Infrastructure" }).click();
    await expect(startIn(page).getByRole("button", { name: "Infrastructure" })).toHaveAttribute("aria-pressed", "true");
    await expect(startPage(page)).toContainText("Overview");
    expect(await stored(page)).toBe("/infrastructure");
    await expect(page.getByText("Kept in this browser.")).toBeVisible();

    // Then a page in it
    await startPage(page).click();
    await expect(page.getByRole("option")).toHaveText([
      /^Overview\s*Default$/, "Customer MCEs", "Seeds & KV Clusters", "Inventory Management", "Policies", "Configs", "Quick Links",
    ]);
    await page.getByRole("option", { name: "Inventory Management" }).click();
    await expect(startPage(page)).toContainText("Inventory Management");
    expect(await stored(page)).toBe("/inventory");

    await page.getByRole("button", { name: /alice/i }).click();
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.waitForURL("**/login");
    await devLogin(page);
    await page.waitForURL((url) => url.pathname === "/inventory");
    // Its reads are not mocked here: the sidebar says where it landed
    await expect(sidebar(page).getByRole("link", { name: "Inventory Management" })).toHaveAttribute("aria-current", "page");
    await staysOn(page, "/inventory");
  });

  test("switching back to Customers starts on the Dashboard again", async ({ page, baseURL }) => {
    await signedIn(page, baseURL);
    await chosen(page, "/inventory");
    await page.goto("/settings");
    await page.waitForLoadState("domcontentloaded");
    await expect(startIn(page).getByRole("button", { name: "Infrastructure" })).toHaveAttribute("aria-pressed", "true");
    await expect(startPage(page)).toContainText("Inventory Management");
    await startIn(page).getByRole("button", { name: "Customers" }).click();
    await expect(startPage(page)).toContainText("Dashboard");
    expect(await stored(page)).toBe("/");
  });

  test("a deep link still wins over the start page", async ({ page }) => {
    await signedOut(page);
    await chosen(page, "/infrastructure");
    await page.goto("/clusters");
    await page.waitForURL((url) => url.pathname === "/login" && url.searchParams.get("redirect") === "/clusters");
    await devLogin(page);
    await page.waitForURL((url) => url.pathname === "/clusters");
    await staysOn(page, "/clusters");
  });

  test("a viewer's stored Infrastructure page falls back to the Dashboard, and Settings offers only Customers' pages, no workspace", async ({ page }) => {
    await signedOut(page, "viewer");
    await chosen(page, "/inventory");
    await page.goto("/login");
    await page.waitForLoadState("domcontentloaded");
    await devLogin(page, "viewer");
    await page.waitForURL((url) => url.pathname === "/");
    await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible();
    await staysOn(page, "/");

    await sidebar(page).getByRole("link", { name: "Settings" }).click();
    await expect(startPage(page)).toContainText("Dashboard");
    // One workspace: no workspace to pick, only the page
    await expect(startIn(page)).toHaveCount(0);
    await startPage(page).click();
    await expect(page.getByRole("option")).toHaveText([/^Dashboard\s*Default$/, "Clusters", "Flavors", "Addons", "Approvals", "Audit", "Lints"]);
  });

  test("Wingman's address opens the start page once; the Dashboard, the Customers switch and a reload stay", async ({ page, baseURL }) => {
    const visited = await signedIn(page, baseURL);
    await chosen(page, "/infrastructure");

    await page.goto("/");
    await page.waitForURL((url) => url.pathname === "/infrastructure");
    // Straight from the address, not through a login
    expect(visited).not.toContain("/login");
    await expect(page.getByRole("heading", { name: "Infrastructure", level: 1 })).toBeVisible();

    // The top bar's Customers switch goes to "/", and stays there
    await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Customers" }).click();
    await page.waitForURL((url) => url.pathname === "/");
    await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible();
    await staysOn(page, "/");

    await page.reload();
    await page.waitForLoadState("domcontentloaded");
    await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible();
    await staysOn(page, "/");

    await sidebar(page).getByRole("link", { name: "Clusters" }).click();
    await page.waitForURL((url) => url.pathname === "/clusters");
    await sidebar(page).getByRole("link", { name: "Dashboard" }).click();
    await page.waitForURL((url) => url.pathname === "/");
    await staysOn(page, "/");
  });

  test("a tab whose first page is another page never goes on to the start page", async ({ page, baseURL }) => {
    const visited = await signedIn(page, baseURL);
    await chosen(page, "/infrastructure");

    await page.goto("/clusters");
    await page.waitForLoadState("domcontentloaded");
    expect(visited).not.toContain("/login");
    await sidebar(page).getByRole("link", { name: "Dashboard" }).click();
    await page.waitForURL((url) => url.pathname === "/");
    await staysOn(page, "/");
  });
});
