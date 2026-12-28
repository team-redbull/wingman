/**
 * What Search (Ctrl K, ⌘K on a Mac; ADR-0080) can open, built from the reads
 * the pages already make: the clusters, the flavors, the add-on catalog, the
 * pending merge requests, an admin's MCEs and seeds, the sidebar's pages and
 * a few actions. A viewer's items are the Customers workspace's only: no KV
 * cluster, MCE, seed, Infrastructure page or admin action (ADR-0067,
 * ADR-0068), whatever a read held.
 */

import type { LucideIcon } from "lucide-react";
import { approvalHref } from "@/lib/approvals";
import { clusterHref, clustersHref, placeOf } from "@/lib/clusters";
import { addonHref } from "@/lib/day2";
import { mceHref } from "@/lib/infrastructure";
import { isKvCluster, isSeed, tenantClusters } from "@/lib/workspaces";
import type { ClusterStatus, Mce, MRDetail, SpecEntry } from "@/types";
import type { CatalogEntry } from "@/types/day2";

/** The result groups, in their order when nothing is typed (`recent` holds the items last opened). */
export type SearchGroupId = "recent" | "actions" | "pages" | "clusters" | "flavors" | "addons" | "approvals" | "mces";

/** What an item does that is not a link: the red Freeze changes dialog (ADR-0079). */
export type SearchAction = "freeze-changes";

export interface SearchItem {
  /** Stable while the thing exists: what the recent list remembers. */
  id: string;
  group: Exclude<SearchGroupId, "recent">;
  label: string;
  /** A few muted words beside the label: where it is, its version, its team. */
  hint?: string;
  /** Text matched after the label: a cluster's site and MCE, an MR's author, a page's workspace. */
  keywords?: string[];
  /** A short tag after the label: `KV`, `Seed`. */
  tag?: string;
  href?: string;
  action?: SearchAction;
  /** Why it cannot be opened now: a change freeze's hint (ADR-0079); `null` or absent when it can. */
  disabled?: string | null;
  icon?: LucideIcon;
}

/** A sidebar entry, as `components/layout/sidebar-nav.tsx` lists it. */
export interface PageLink {
  label: string;
  href: string;
  icon?: LucideIcon;
  /** Its sidebar group's name ("Governance", "Infrastructure"), matched too. */
  section?: string;
}

/** What the items are built from; a read not made (or not answered yet) is absent. */
export interface SearchSources {
  admin: boolean;
  clusters?: readonly ClusterStatus[];
  specs?: readonly SpecEntry[];
  addons?: readonly CatalogEntry[];
  approvals?: readonly MRDetail[];
  /** An admin's MCE-level folders (Customer MCEs and seeds); a viewer's are ignored. */
  mces?: readonly Mce[];
  /** The two workspaces' sidebar pages; a viewer gets the Customers ones only. */
  pages: { customers: readonly PageLink[]; infrastructure: readonly PageLink[] };
  /** The hint of the change freeze that holds the platform's writes, or `null` (ADR-0079). */
  frozen: string | null;
  /** While another network is shown, the hint that holds every action, the red button's too (ADR-0081). */
  readOnly?: string | null;
}

function clusterItem(cluster: ClusterStatus, admin: boolean): SearchItem {
  const kv = isKvCluster(cluster);
  return {
    id: `cluster:${cluster.name}:${cluster.site}:${cluster.mce ?? ""}`,
    group: "clusters",
    label: cluster.name,
    // A viewer's cluster names no MCE (ADR-0068): its site alone
    hint: admin ? placeOf(cluster) : cluster.site,
    keywords: admin ? [cluster.site, cluster.mce ?? "", cluster.spec_name ?? ""] : [cluster.site, cluster.spec_name ?? ""],
    tag: kv ? "KV" : undefined,
    href: clusterHref(admin ? cluster : { ...cluster, mce: null }),
  };
}

const flavorItem = (spec: SpecEntry): SearchItem => ({
  id: `flavor:${spec.metadata.name}`,
  group: "flavors",
  label: spec.metadata.name,
  hint: spec.metadata.version ? `v${spec.metadata.version}` : undefined,
  keywords: spec.metadata.description ? [spec.metadata.description] : [],
  href: `/specs/${encodeURIComponent(spec.metadata.name)}`,
});

const addonItem = (addon: CatalogEntry): SearchItem => ({
  id: `addon:${addon.team}/${addon.name}`,
  group: "addons",
  label: addon.name,
  hint: addon.team,
  keywords: [addon.team],
  href: addonHref(addon.team, addon.name),
});

function approvalItem(mr: MRDetail): SearchItem {
  const href = approvalHref(mr);
  return {
    id: `mr:${href}`,
    group: "approvals",
    label: mr.title,
    hint: `!${mr.iid} · ${mr.team ?? mr.repo}`,
    keywords: [mr.team ?? mr.repo, mr.author.username, mr.author.name, mr.source_branch, `!${mr.iid}`],
    href,
  };
}

/** An MCE or a seed opens its page (ADR-0082); another network's has none, so its hosted clusters, or the seeds' list (ADR-0081). */
function mceItem(mce: Mce, remote: boolean): SearchItem {
  const seed = isSeed(mce);
  const list = seed ? "/seeds" : clustersHref({ site: mce.site, mce: mce.name });
  return {
    id: `mce:${mce.site}/${mce.name}`,
    group: "mces",
    label: mce.name,
    hint: mce.site,
    keywords: [mce.site, mce.zone ?? ""],
    tag: seed ? "Seed" : undefined,
    href: remote ? list : mceHref(mce),
  };
}

const pageItem = (page: PageLink): SearchItem => ({
  id: `page:${page.href}`,
  group: "pages",
  label: page.label,
  keywords: page.section ? [page.section] : [],
  href: page.href,
  icon: page.icon,
});

/** An admin's: the create forms a whole-platform freeze holds, as the Overview's buttons, and the red button. */
function actionItems(frozen: string | null, readOnly: string | null): SearchItem[] {
  const held = readOnly ?? frozen;
  return [
    { id: "action:new-cluster", group: "actions", label: "New cluster", keywords: ["create"], href: "/clusters/new", disabled: held },
    { id: "action:new-flavor", group: "actions", label: "New flavor", keywords: ["create spec"], href: "/specs/new", disabled: held },
    // A freeze is its own scope's exception: another may be opened while one holds (ADR-0079);
    // another network shown read-only holds it too (ADR-0081)
    { id: "action:freeze-changes", group: "actions", label: "Freeze changes", keywords: ["change freeze"], action: "freeze-changes", disabled: readOnly },
  ];
}

/** Each page once, in the sidebar's order (Documentation and Settings are in both workspaces). */
function pagesOf(pages: SearchSources["pages"], admin: boolean): PageLink[] {
  const all = admin ? [...pages.customers, ...pages.infrastructure] : [...pages.customers];
  const seen = new Set<string>();
  return all.filter((page) => {
    if (seen.has(page.href)) return false;
    seen.add(page.href);
    return true;
  });
}

/** Every item the signed-in role may open, grouped by kind in their order. */
export function searchItems(sources: SearchSources): SearchItem[] {
  const { admin } = sources;
  const clusters = admin ? (sources.clusters ?? []) : tenantClusters(sources.clusters ?? []);
  return [
    ...(admin ? actionItems(sources.frozen, sources.readOnly ?? null) : []),
    ...pagesOf(sources.pages, admin).map(pageItem),
    ...clusters.map((cluster) => clusterItem(cluster, admin)),
    ...(sources.specs ?? []).map(flavorItem),
    ...(sources.addons ?? []).map(addonItem),
    ...(sources.approvals ?? []).map(approvalItem),
    ...(admin ? (sources.mces ?? []).map((mce) => mceItem(mce, Boolean(sources.readOnly))) : []),
  ];
}
