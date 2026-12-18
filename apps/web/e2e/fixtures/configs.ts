/**
 * Configs as day1 answers them (ADR-0077): a machine config several things
 * use, an unused one, a done replacement's old config, a cluster's own tuning
 * profile left by a deleted cluster, and one an open MR already deletes.
 */

import type { Page, Route } from "@playwright/test";
import type { ConfigItem, ConfigList, ConfigUsedBy } from "../../types";
import { fulfillProblem, json, mockMR } from "./api-handlers";

const NOBODY: ConfigUsedBy = { clusters: [], flavors: [], merge_requests: [], policies: [], defaults: false };

const config = (path: string, patch: Partial<ConfigItem>): ConfigItem => ({
  kind: "machine-config",
  name: path.split("/").pop()?.replace(/\.(bu|yaml)$/, "") ?? path,
  cluster: null,
  path,
  state: "unused",
  used_by: NOBODY,
  replaced_by: [],
  deleting: null,
  last_change: { short_id: "a1b2c3d4", title: "Add it", author: "alice", at: "2026-09-01T10:00:00Z", web_url: "https://gitlab.example.com/c/a1b2c3d4" },
  ...patch,
});

export const RING = "mc-files/nic-ring-buffer.bu";
export const HUGEPAGES = "mc-files/worker-hugepages-1g.bu";
export const RING_V1 = "mc-files/nic-ring-buffer-v1.bu";
export const SWIFT = "tuning/prod-swift-site1/tuned-pinned-irq.yaml";
export const CONNTRACK = "tuning/tuned-conntrack.yaml";

export const CONFIGS: ConfigList = {
  last_commit_id: "c0ffee1234567890",
  configs: [
    config(RING, {
      state: "used",
      used_by: {
        clusters: [
          { name: "ocp4-prod-lark-site1", site: "site1", mce: "ocp4-prod-mce-site1-a", nodepools: ["prod-lark-site1-dell-r660"] },
          { name: "ocp4-prod-heron-site1", site: "site1", mce: "ocp4-prod-mce-site1-a", nodepools: [] },
        ],
        flavors: [{ name: "agent-gpu", versions: ["1.1.0", "1.0.0"] }],
        merge_requests: [{ repo: "specs", iid: 12, title: "[Wingman/Specs] Update spec agent-dell to v1.1.0", web_url: "https://gitlab.example.com/mr/12" }],
        policies: ["ring-buffer-v1"],
        defaults: true,
      },
    }),
    config(RING_V1, { replaced_by: ["ring-buffer-v1"] }),
    config(HUGEPAGES, { last_change: { short_id: "d4c3b2a1", title: "Add 1G huge pages", author: "bob", at: new Date().toISOString(), web_url: "https://gitlab.example.com/c/d4c3b2a1" } }),
    config("mc-files/templates/nm-conf-template-dell.bu", {
      kind: "network-template",
      name: "dell",
      state: "used",
      used_by: { ...NOBODY, clusters: [{ name: "ocp4-prod-lark-site1", site: "site1", mce: "ocp4-prod-mce-site1-a", nodepools: ["prod-lark-site1-dell-r660"] }] },
    }),
    config(CONNTRACK, { kind: "tuning-profile", deleting: { repo: "day1", iid: 40, title: `[Wingman/Day1] Delete config ${CONNTRACK}`, web_url: "https://gitlab.example.com/mr/40" } }),
    config(SWIFT, { kind: "tuning-variant", name: "tuned-pinned-irq", cluster: "prod-swift-site1", state: "orphaned" }),
  ],
};

/** Every delete the page sent, as its query. */
export type Deleted = string[];

/**
 * Route the configs API: the list, and a delete that opens an MR, or, for a
 * path in `inUse`, the refusal day1 answers when something names it by then.
 */
export async function mockConfigs(page: Page, list: ConfigList = CONFIGS, inUse: string[] = []): Promise<Deleted> {
  const deleted: Deleted = [];
  await page.route(/\/api\/day1\/configs(\?.*)?$/, async (route: Route) => {
    const request = route.request();
    if (request.method() === "GET") return json(route, list);
    const url = new URL(request.url());
    const path = url.searchParams.get("path") ?? "";
    deleted.push(url.search);
    if (inUse.includes(path)) {
      return fulfillProblem(route, 409, "CONFIG_IN_USE", `${path} is in use now: it was not deleted`, {
        problems: ["open merge request !44 in the day1 repo: [Wingman/Day1] Create policy bigger-pages"],
      });
    }
    return json(route, mockMR({ iid: 45, repo: "day1", title: `[Wingman/Day1] Delete config ${path}` }));
  });
  return deleted;
}
