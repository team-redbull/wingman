import type { Page } from "@playwright/test";

/**
 * Edit cluster's two views of the file (ADR-0075's 2026-12-18 amendment):
 * Nodepools (the logical nodepools' cards) and YAML (the text). An edit opens
 * on Nodepools when the file has a logical nodepool, else on YAML.
 */
export const showView = (page: Page, view: "nodepools" | "yaml") => page.getByTestId(`edit-view-${view}`).click();

/** The YAML view's text field. */
export const fileText = (page: Page) => page.getByLabel("Cluster file");

/** Switches to YAML and writes `text` as the cluster file. */
export async function fillFile(page: Page, text: string): Promise<void> {
  await showView(page, "yaml");
  await fileText(page).fill(text);
}
