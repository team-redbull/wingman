import type { Page } from "@playwright/test";

/**
 * A tab of the cluster page by its name (ADR-0078: Overview, Nodepools, Drift,
 * History), never the Nodepools tab's own Nodepools | YAML switch.
 */
export const clusterTab = (page: Page, name: "Overview" | "Nodepools" | "Drift" | "History") =>
  page.getByRole("tablist", { name: "Cluster" }).getByRole("tab", { name, exact: true });

/** Opens the cluster page's Nodepools tab (once the page is open). */
export const openNodepoolsTab = (page: Page) => clusterTab(page, "Nodepools").click();
