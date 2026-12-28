/**
 * Every query key outside `day2` (lib/day2.ts) and Inventory
 * (lib/api/inventory.ts), in one place. TanStack matches a key by value and
 * by prefix, so these arrays are exactly the ones the pages spelled inline
 * before 3.18.5 (but a flavor's
 * history, moved under it in 3.19.1): keys.test.ts holds each to its literal.
 *
 * The prefixes a write invalidates:
 * - `clusters.all`: every cluster read, the list and each cluster's;
 *   `clusters.one(name)` one cluster's (detail, drift, history, nodes, upgrade, ...).
 * - `specs.all`: the flavor list and each flavor's reads, its history and
 *   its file at a commit included (3.19.1: they were their own namespaces,
 *   so a flavor write or a merged flavor MR left the history stale).
 * - `approvals.all`, `audit.all`: both services' lists (approvals.ts says why
 *   both are here); the approval page leaves its own detail out by predicate.
 * - `placement.all`: every placement read.
 *
 * `drift-summary`, `bulk-status` and `upgrades` sit where a
 * cluster's name does; cluster names follow `ocp4-<env>-<name>-<site>`, so
 * none collides.
 */

import type { PlacementQuery } from "@/lib/placement";
import type { HardwareChoice, KvChoices } from "@/types";
import type { Service } from "./approvals";

const clusters = {
  all: ["clusters"] as const,
  driftSummary: ["clusters", "drift-summary"] as const,
  bulkStatus: (input: { name: string; mce?: string }[]) => ["clusters", "bulk-status", input] as const,
  /** Every cluster's newest upgrade run: under `clusters.all`, so the list's Refresh reads it too. */
  upgrades: ["clusters", "upgrades"] as const,
  one: (name: string) => ["clusters", name] as const,
  detail: (name: string) => ["clusters", name, "detail"] as const,
  liveStatus: (name: string, mce: string) => ["clusters", name, "live-status", mce] as const,
  drift: (name: string) => ["clusters", name, "drift"] as const,
  /** What the cluster's flavor lists (ADR-0075): under the cluster, so a sync or an edit reads it again. */
  flavorAddons: (name: string) => ["clusters", name, "flavor-addons"] as const,
  /** Every history of the cluster (day1's file; day2's values are `day2Keys.history`). */
  histories: (name: string) => ["clusters", name, "history"] as const,
  history: (name: string) => ["clusters", name, "history", "day1"] as const,
  network: (name: string) => ["clusters", name, "network"] as const,
  nodes: (name: string) => ["clusters", name, "nodes"] as const,
  /** The VMs a KV cluster runs, from server-scan (ADR-0074). */
  kvVms: (name: string) => ["clusters", name, "kv-vms"] as const,
  provisionRun: (name: string) => ["clusters", name, "provision-run"] as const,
  deleteWorkflow: (name: string) => ["clusters", name, "delete-workflow"] as const,
  syncPreview: (name: string, where: string, hardware: HardwareChoice[]) =>
    ["clusters", name, "sync-preview", where, hardware] as const,
  upgradeRun: (name: string) => ["clusters", name, "upgrade-run"] as const,
  upgradeTargets: (name: string) => ["clusters", name, "upgrade-targets"] as const,
  scaleOptions: (name: string) => ["clusters", name, "scale"] as const,
  scaleRun: (name: string) => ["clusters", name, "scale-run"] as const,
  /** The cluster against the platform's policies (ADR-0076): under it, so an edit reads it again. */
  policies: (name: string) => ["clusters", name, "policies"] as const,
  /** An edit's replacement offers, by the request's JSON (ADR-0076). */
  policySwaps: (name: string, body: string) => ["clusters", name, "policy-swaps", body] as const,
};

const specs = {
  all: ["specs"] as const,
  one: (name: string) => ["specs", name] as const,
  clusters: (name: string) => ["specs", name, "clusters"] as const,
  drift: (name: string) => ["specs", name, "drift"] as const,
  rollout: (name: string) => ["specs", name, "rollout"] as const,
  templateSchema: ["specs", "template-schema"] as const,
  sharedTemplate: ["specs", "shared-template"] as const,
  history: (name: string) => ["specs", name, "history"] as const,
  atSha: (name: string, sha: string | null) => ["specs", name, "at-sha", sha] as const,
};

const approvals = {
  all: ["approvals"] as const,
  list: (service: Service) => ["approvals", service] as const,
  /** `id` is the `/approvals/[id]` segment. */
  detail: (id: string) => ["approvals", "detail", id] as const,
  /** Under the detail's key: a change elsewhere does not read it again, a reload of the MR does. */
  rollout: (id: string, sha: string | undefined) => ["approvals", "detail", id, "rollout", sha] as const,
};

const audit = {
  all: ["audit"] as const,
  commits: (service: Service) => ["audit", service, "commits"] as const,
  mergeRequests: (service: Service) => ["audit", service, "mrs"] as const,
  /** `repo` is the commit's (day1, specs or day2). */
  commitDiff: (repo: string, id: string) => ["audit", repo, "commit-diff", id] as const,
  /** `mr` is `mrKey(mr)` (lib/approvals.ts). */
  mrDiff: (mr: string) => ["audit", "mr-diff", mr] as const,
};

const fleet = {
  sites: ["sites"] as const,
  mcesAt: (site: string) => ["mces", site] as const,
  /** Every MCE: `"all"` where a site's name goes (a follow-up: a site named `all` would share it). */
  allMces: ["mces", "all"] as const,
  infraEnvs: (mce: string) => ["mce-infraenvs", mce] as const,
  nodeTypes: (mce: string) => ["mce-node-types", mce] as const,
  zones: (mce: string) => ["mce-zones", mce] as const,
  fleetNodeTypes: ["fleet-node-types"] as const,
  /** server-scan's servers by node type; `"all"` for every site. */
  serverSupply: (site: string | undefined) => ["node-type-servers", site ?? "all"] as const,
  openshiftVersions: (mce: string | undefined) => ["mce-openshift-versions", mce] as const,
  machineConfigs: ["machine-configs"] as const,
  tuningProfiles: ["tuning-profiles"] as const,
  quickLinks: ["quick-links"] as const,
  platforms: ["platforms"] as const,
};

const seeds = {
  /** A seed's next KV cluster for the dialog's choices (ADR-0069). */
  kvDraft: (seed: string, choices: KvChoices) => ["seeds", seed, "kv-cluster-draft", choices] as const,
};

/** The workflows that create an MCE and add a node to one (ADR-0082). */
const mces = {
  /** Both workflows' runs, and whether each may be started here. */
  runs: ["mce-runs"] as const,
  /** What each Customer MCE's `values.yaml` sets. */
  values: ["mce-values"] as const,
  /** Its own nodes, not its hosted clusters'. */
  nodes: (mce: string) => ["mce-nodes", mce] as const,
  nodeCandidates: (mce: string) => ["mce-node-candidates", mce] as const,
};

/** The platform's policies (ADR-0076): a write or a merged policy MR reads them again. */
const policies = {
  all: ["policies"] as const,
  /** A policy form's preview, by the document's JSON. */
  preview: (body: string) => ["policies", "preview", body] as const,
  /** The change freezes (ADR-0079): under the policies, so a policy write reads them again. */
  freezes: ["policies", "freezes"] as const,
};

/** Every config and what uses it (ADR-0077): a delete, a policy write or a merged MR reads it again. */
const configs = {
  all: ["configs"] as const,
  /** A New machine config form's check, by the request's JSON. */
  check: (body: string) => ["configs", "check", body] as const,
};

const placement = {
  all: ["placement"] as const,
  query: (query: PlacementQuery | null) => ["placement", query] as const,
};

export const day1Keys = {
  clusters,
  specs,
  approvals,
  audit,
  configs,
  fleet,
  mces,
  placement,
  policies,
  seeds,
  /** The new-cluster form's name suggestion for `{site, mce, flavor}`. */
  nameSuggestion: (params: Record<string, string> | null) => ["name-suggestion", params] as const,
  /** The flavor editor's cluster-file preview, by the request's JSON. */
  flavorClusterPreview: (body: string) => ["flavor-cluster-preview", body] as const,
  build: (service: Service) => ["build", `/api/${service}/build`] as const,
  /** The other networks and their imports (ADR-0081): always this network's read. */
  networks: ["networks"] as const,
};
