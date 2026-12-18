/**
 * Change freezes (ADR-0079) for the mocked specs: a freeze as day1 answers
 * it, the board, and its routes (the board, the red button's create and Lift).
 */

import type { Page, Route } from "@playwright/test";
import type { Freeze, FreezeBoard, PendingFreeze, PolicyStatus } from "../../types";
import { json, mockMR } from "./api-handlers";

export function freeze(overrides: Partial<Freeze> = {}): Freeze {
  return {
    name: "freeze-site2-incident",
    reason: "Storage incident in site2",
    state: "active",
    starts: "2026-12-01T00:00:00Z",
    started_at: "2026-12-01T00:00:00Z",
    until: "2030-12-31T18:00:00Z",
    whole_platform: false,
    sites: ["site2"],
    mces: [],
    opened_by: "alice",
    approved_at: "2026-12-01T00:05:00Z",
    last_commit_id: "4e1f0c2d9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d",
    ...overrides,
  };
}

/** The holiday freeze of the whole platform, picked ahead. */
export const HOLIDAYS = freeze({
  name: "freeze-holidays",
  reason: "Holiday change freeze",
  state: "upcoming",
  starts: "2030-12-24T18:00:00Z",
  started_at: "2030-12-24T18:00:00Z",
  until: "2030-12-27T06:00:00Z",
  whole_platform: true,
  sites: [],
  approved_at: "2026-12-10T09:00:00Z",
});

export const board = (freezes: Freeze[], pending: PendingFreeze[] | null = []): FreezeBoard => ({
  now: "2026-12-19T10:00:00Z",
  freezes,
  pending,
});

/** A freeze as the policies list carries it: its kind and its state, for the Attention card. */
export const asPolicy = (f: Freeze): PolicyStatus => ({
  name: f.name, kind: "freeze", summary: `frozen until ${f.until}`, policy: null, last_commit_id: f.last_commit_id,
  load_error: null, load_problems: [], problems: [], measured: 0, over: [], unmeasured: null, on_from: [], flavors: [],
  defaults: false, overdue: false, retirement: null, freeze: f,
});

export type FreezeSent = { path: string; body: unknown }[];

/**
 * Route `GET /api/day1/freezes` to `answer` (read again on each call, so a
 * test may change it), and the freeze writes: a new freeze policy and a Lift,
 * each answered with its MR. Register it after the dashboard's defaults.
 */
export async function mockFreezes(page: Page, answer: () => FreezeBoard): Promise<FreezeSent> {
  const sent: FreezeSent = [];
  await page.route("**/api/day1/freezes", (route: Route) => json(route, answer()));
  await page.route(/\/api\/day1\/policies(\/[^/]+\/lift)?$/, (route: Route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.fallback();
    const path = new URL(request.url()).pathname;
    const body = request.postDataJSON() as { metadata?: { name: string } } | null;
    sent.push({ path, body });
    const lift = path.endsWith("/lift");
    const name = lift ? decodeURIComponent(path.split("/").at(-2) ?? "") : body?.metadata?.name ?? "";
    return json(route, mockMR({ iid: lift ? 42 : 41, repo: "day1", title: `[Wingman/Day1] ${lift ? "Update" : "Create"} policy ${name}` }), 201);
  });
  return sent;
}
