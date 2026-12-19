/**
 * The Configs page (ADR-0077) as the web shows it: the kinds and their
 * groups, a row's few words (who uses it, when it last changed), the
 * filters, and the Infrastructure overview's Attention items. Day1 decides
 * what is used (`domain/config_usage.py`); nothing here second-guesses it.
 */

import { plural } from "@/lib/utils";
import type { ConfigItem, ConfigKind, PolicyStatus } from "@/types";

/** The page's groups, in order: the files of `mc-files/`, then `tuning/`. */
export const GROUPS: readonly { id: string; title: string; kinds: readonly ConfigKind[]; hint: string }[] = [
  {
    id: "machine-configs",
    title: "Machine configs",
    kinds: ["machine-config"],
    hint: "Static files of mc-files/ a nodepool names in its configs (legacy/ is never listed).",
  },
  {
    id: "network-templates",
    title: "Network templates",
    kinds: ["network-template"],
    hint: "mc-files/templates/: the CI renders each cluster's own network config from its hardware type's template.",
  },
  {
    id: "tuning-profiles",
    title: "Tuning profiles",
    kinds: ["tuning-profile", "tuning-variant"],
    hint: "tuning/: shared profiles, and the profiles one cluster has of its own (tuning/<cluster>/).",
  },
];

/** A file nothing names: unused, or left by a deleted cluster. */
export const isUnused = (config: Pick<ConfigItem, "state">): boolean => config.state !== "used";

/** Delete is offered for a file nothing names that no open merge request deletes already. */
export const canDelete = (config: Pick<ConfigItem, "state" | "deleting">): boolean =>
  isUnused(config) && config.deleting === null;

/** The name a row shows: a cluster's own profile is `<cluster>/<name>`. */
export const shownName = (config: Pick<ConfigItem, "name" | "cluster">): string =>
  config.cluster ? `${config.cluster}/${config.name}` : config.name;

/** Who uses it, in a few words: `3 clusters · 1 flavor · defaults`; empty when nothing does. */
export function usedBySummary(config: Pick<ConfigItem, "used_by">): string {
  const { clusters, flavors, merge_requests, policies, defaults } = config.used_by;
  return [
    clusters.length > 0 && plural(clusters.length, "cluster"),
    flavors.length > 0 && plural(flavors.length, "flavor"),
    merge_requests.length > 0 && plural(merge_requests.length, "open MR"),
    policies.length > 0 && plural(policies.length, "policy", "policies"),
    defaults && "defaults",
  ]
    .filter((part): part is string => Boolean(part))
    .join(" · ");
}

export type ConfigFilter = "all" | "unused";

/** The rows a filter and a search show; the search matches names, paths and who uses them. */
export function filterConfigs(configs: readonly ConfigItem[], filter: ConfigFilter, query: string): ConfigItem[] {
  const needle = query.trim().toLowerCase();
  return configs.filter((config) => {
    if (filter === "unused" && !isUnused(config)) return false;
    if (!needle) return true;
    const { clusters, flavors, policies } = config.used_by;
    const words = [config.path, shownName(config), ...clusters.map((c) => c.name), ...flavors.map((f) => f.name), ...policies];
    return words.some((word) => word.toLowerCase().includes(needle));
  });
}

const DAY = 24 * 60 * 60 * 1000;

/** When a file last changed, in a few words: `today`, `3 days ago`, `5 months ago`. */
export function changedAgo(iso: string, now: number = Date.now()): string {
  const days = Math.max(0, Math.floor((now - Date.parse(iso)) / DAY));
  if (days === 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  if (days < 730) return `${Math.floor(days / 30)} months ago`;
  return `${Math.floor(days / 365)} years ago`;
}

/** One line of the Infrastructure overview's Attention card: what wants an admin, and where it is fixed. */
export interface AttentionItem {
  id: string;
  count: number;
  label: string;
  href: string;
  hint: string;
  /** `quiet`: good news that still wants a step (a replacement done); `danger`: changes are frozen; `warning` for the rest. */
  tone: "warning" | "quiet" | "danger";
}

/** How many configs nothing names and no open MR deletes yet (what wants an admin); `undefined` until read. */
export const unusedCount = (configs: readonly ConfigItem[] | undefined): number | undefined =>
  configs?.filter(canDelete).length;

/**
 * What wants an admin, from the configs and the policies already read: the
 * unused configs no MR deletes yet, what is over a limit, the replacements
 * done and those overdue. Items with nothing in them are left out; an unread source adds none.
 */
export function attentionItems(configs: readonly ConfigItem[] | undefined, policies: readonly PolicyStatus[] | undefined): AttentionItem[] {
  const items: AttentionItem[] = [];
  // The change freezes first (ADR-0079): while one is active, nothing in its scope changes
  const freezes = (state: "active" | "upcoming") => (policies ?? []).filter((p) => p.freeze?.state === state).length;
  const active = freezes("active");
  if (active > 0) {
    items.push({ id: "freezes-active", count: active, label: active === 1 ? "active freeze" : "active freezes", href: "/policies", hint: "Every write in its scope is refused until it ends; Lift ends it early by an MR.", tone: "danger" });
  }
  const upcoming = freezes("upcoming");
  if (upcoming > 0) {
    items.push({ id: "freezes-upcoming", count: upcoming, label: upcoming === 1 ? "upcoming freeze" : "upcoming freezes", href: "/policies", hint: "Picked ahead: it starts on its own at its time.", tone: "quiet" });
  }
  const unused = (configs ?? []).filter(canDelete);
  const left = unused.filter((c) => c.state === "orphaned").length;
  if (unused.length > 0) {
    items.push({
      id: "unused-configs",
      count: unused.length,
      label: unused.length === 1 ? "unused config" : "unused configs",
      href: "/configs?show=unused",
      tone: "warning",
      hint: `Nothing names ${unused.length === 1 ? "it" : "them"}: no cluster, flavor, open MR, policy or default.${
        left > 0 ? ` ${left} ${left === 1 ? "is" : "are"} left by deleted clusters.` : ""
      } Delete opens an MR; one an open MR deletes already is not counted.`,
    });
  }
  const over = (measure: "cluster-nodes" | "mce-servers") =>
    new Set((policies ?? []).filter((p) => p.policy?.spec.limit?.measure === measure).flatMap((p) => p.over.map((o) => o.name))).size;
  const clustersOver = over("cluster-nodes");
  if (clustersOver > 0) {
    items.push({ id: "clusters-over", count: clustersOver, label: clustersOver === 1 ? "cluster over a node limit" : "clusters over a node limit", href: "/policies", hint: "Kept as they are: they may shrink, never grow.", tone: "warning" });
  }
  const mcesOver = over("mce-servers");
  if (mcesOver > 0) {
    items.push({ id: "mces-over", count: mcesOver, label: mcesOver === 1 ? "MCE over a server limit" : "MCEs over a server limit", href: "/policies", hint: "Install servers is refused there until it is under.", tone: "warning" });
  }
  const done = (policies ?? []).filter((p) => p.retirement?.done).length;
  if (done > 0) {
    items.push({ id: "replacements-done", count: done, label: done === 1 ? "replacement done" : "replacements done", href: "/policies", hint: "Nothing uses what it replaces: Retire deletes the old config and the policy by one MR.", tone: "quiet" });
  }
  const overdue = (policies ?? []).filter((p) => p.overdue && !p.retirement?.done).length;
  if (overdue > 0) {
    items.push({ id: "replacements-overdue", count: overdue, label: overdue === 1 ? "overdue replacement" : "overdue replacements", href: "/policies", hint: "Past the deadline, still on clusters: Apply opens each cluster's own MR.", tone: "warning" });
  }
  return items;
}
