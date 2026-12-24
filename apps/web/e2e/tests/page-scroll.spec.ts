/**
 * The window scrolls the page, wherever the pointer is (mocked; the bugs
 * found on 2026-12-24): with the pointer on the sidebar a short window still
 * reaches the bottom of Settings, the sidebar and the top bar stay in place,
 * and the page ends at its content, never in an empty band below the shell
 * (once the content scrolled in its own box, and the add-ons announcement,
 * placed against the window, stretched the window past it).
 */

import { test, expect, type Page } from "@playwright/test";
import { go, mockAllApis } from "../fixtures/api-handlers";
import { setUpInventory } from "../fixtures/inventory";

const SHORT = { width: 1280, height: 420 };

/** Wheels down with the pointer on the sidebar until the window stops. */
async function scrollFromTheSidebar(page: Page) {
  await page.mouse.move(100, SHORT.height - 60);
  await expect(async () => {
    await page.mouse.wheel(0, 2_000);
    const { y, max } = await page.evaluate(() => ({ y: window.scrollY, max: document.documentElement.scrollHeight - window.innerHeight }));
    expect(max).toBeGreaterThan(0);
    expect(Math.abs(max - y)).toBeLessThanOrEqual(1);
  }).toPass();
}

/** The sidebar and the top bar fill their places, and the page's content ends at the window's bottom. */
async function expectShellInPlace(page: Page) {
  const boxes = await page.evaluate(() => {
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    return { sidebar: box("#app-sidebar"), header: box("header"), main: box("main"), height: window.innerHeight };
  });
  // Within a pixel: on a page of a fractional height, a sticky box at the end may sit half a pixel off
  const within = (actual: number, expected: number) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1);
  within(boxes.header.top, 0);
  within(boxes.sidebar.top, 0);
  within(boxes.sidebar.bottom, boxes.height);
  within(boxes.main.bottom, boxes.height);
}

test.describe("Scrolling the page", () => {
  test.use({ viewport: SHORT });

  test("Settings scrolls to its end with the pointer on the sidebar", async ({ page }) => {
    await mockAllApis(page);
    await go(page, "/settings");
    await expect(page.getByRole("heading", { name: "Platform" })).toBeAttached();
    await scrollFromTheSidebar(page);
    await expect(page.getByRole("heading", { name: "Platform" })).toBeInViewport();
    await expectShellInPlace(page);
  });

  test("a new flavor ends at its last part, the sidebar beside it, with no empty band below", async ({ page }) => {
    await mockAllApis(page);
    await go(page, "/specs/new");
    await expect(page.getByTestId("addons-announcement")).toBeAttached();
    await scrollFromTheSidebar(page);
    await expectShellInPlace(page);
    // The parts' bar sticks below the top bar
    const bar = await page.getByRole("navigation", { name: "Flavor parts" }).boundingBox();
    expect(bar?.y ?? -1).toBeCloseTo(56, 0);
  });

  test("Inventory Management scrolls from the sidebar too", async ({ page }) => {
    await setUpInventory(page);
    await go(page, "/inventory");
    await expect(page.getByTestId("mce-panel")).toBeVisible();
    await scrollFromTheSidebar(page);
    await expectShellInPlace(page);
  });
});
