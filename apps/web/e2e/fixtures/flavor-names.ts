import type { Page } from "@playwright/test";

/** The name {@link nameNodepools} gives nodepool `index` when a spec gives none. */
const poolNameAt = (index: number): string => (index === 0 ? "workers" : `pool-${index + 1}`);

/**
 * Names the flavor editor's nodepools that have no name yet (ADR-0075: a
 * flavor's nodepool needs a name, unique in the flavor): `names[i]`, else
 * `workers` for the first and `pool-<n>` for the others. Only the nodepool
 * cards that are open are named.
 */
export async function nameNodepools(page: Page, names: readonly string[] = []): Promise<void> {
  const fields = page.locator('input[data-testid$="-pool-name"]');
  const count = await fields.count();
  for (let i = 0; i < count; i++) {
    const field = fields.nth(i);
    const index = Number(/nodepool-(\d+)-pool-name/.exec((await field.getAttribute("data-testid")) ?? "")?.[1] ?? i);
    if ((await field.inputValue()) === "") await field.fill(names[index] ?? poolNameAt(index));
  }
}
