/**
 * Search's matching and ranking (ADR-0080): what is typed against each
 * item's label first, then its keywords, best match first; recent items
 * first among equals. Pure, so a test pins the order a person sees.
 */

import type { SearchGroupId, SearchItem } from "./items";

const GROUP_LABEL: Record<SearchGroupId, string> = {
  recent: "Recent",
  actions: "Actions",
  pages: "Pages",
  clusters: "Clusters",
  flavors: "Flavors",
  addons: "Add-ons",
  approvals: "Pending MRs",
  mces: "MCEs",
};

/** Groups of equal best match keep this order. */
const ORDER: readonly SearchGroupId[] = ["recent", "actions", "pages", "clusters", "flavors", "addons", "approvals", "mces"];

export interface SearchGroup {
  id: SearchGroupId;
  label: string;
  items: SearchItem[];
  /** Matches past the group's first few, not listed: typing more narrows them. */
  more: number;
}

/** A group lists its best few while typing; before typing, Recent lists the last few opened. */
const PER_GROUP = 6;
const RECENT_SHOWN = 5;
/** Lifts a recent item above its equals, never above a better match (the tiers are 20 apart at most 5). */
const RECENT_BOOST = 5;

/** Where a name's words start: `ocp4-prod-lark-site1` has `lark`, `r760-mtl` has `mtl`. */
const WORD_BREAK = /[\s\-_/.:·]+/;

/** Every character of `query`, in order, somewhere in `text`: `plk` in `ocp4-prod-lark`. */
function inOrder(query: string, text: string): boolean {
  let at = 0;
  for (const char of query) {
    at = text.indexOf(char, at) + 1;
    if (at === 0) return false;
  }
  return true;
}

/**
 * How well `query` matches an item, 0 for not at all: the whole label (100),
 * its start (80), a word's start (60), anywhere in it (40), every typed word
 * in the label (35) or in the label and keywords (20), and the typed letters
 * in order in a name (10, from three letters, for a long name half typed:
 * `plk` finds `ocp4-prod-lark-site1`; never in a title with spaces).
 */
export function matchScore(item: Pick<SearchItem, "label" | "keywords">, query: string): number {
  const typed = query.trim().toLowerCase();
  if (!typed) return 0;
  const label = item.label.toLowerCase();
  if (label === typed) return 100;
  if (label.startsWith(typed)) return 80;
  if (label.split(WORD_BREAK).some((word) => word.startsWith(typed))) return 60;
  if (label.includes(typed)) return 40;
  const words = typed.split(/\s+/);
  if (words.length > 1 && words.every((word) => label.includes(word))) return 35;
  const text = [label, ...(item.keywords ?? [])].join(" ").toLowerCase();
  if (words.every((word) => text.includes(word))) return 20;
  // A name only: a title's letters in order match almost anything
  if (typed.length >= 3 && words.length === 1 && !/\s/.test(label) && inOrder(typed, label)) return 10;
  return 0;
}

const group = (id: SearchGroupId, items: SearchItem[], more = 0): SearchGroup => ({ id, label: GROUP_LABEL[id], items, more });

/** Before anything is typed: the items last opened, then the actions and the pages. */
function browse(items: readonly SearchItem[], recent: readonly string[]): SearchGroup[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const last = recent.flatMap((id) => byId.get(id) ?? []).slice(0, RECENT_SHOWN);
  const shown = new Set(last.map((item) => item.id));
  const rest = (id: SearchGroupId) => items.filter((item) => item.group === id && !shown.has(item.id));
  return [group("recent", last), group("actions", rest("actions")), group("pages", rest("pages"))].filter(
    (g) => g.items.length > 0
  );
}

interface Scored {
  item: SearchItem;
  score: number;
}

const byScore = (a: Scored, b: Scored) =>
  b.score - a.score || a.item.label.length - b.item.label.length || a.item.label.localeCompare(b.item.label);

/**
 * The groups to show for `query`: before typing, `browse`; while typing,
 * each group's matches best first (a recent one first among equals), its
 * first `PER_GROUP` listed, the group with the best match first.
 */
export function searchResults(items: readonly SearchItem[], query: string, recent: readonly string[]): SearchGroup[] {
  if (!query.trim()) return browse(items, recent);
  const recentIds = new Set(recent);
  const matches = new Map<SearchGroupId, Scored[]>();
  for (const item of items) {
    const score = matchScore(item, query);
    if (score === 0) continue;
    const scored = { item, score: score + (recentIds.has(item.id) ? RECENT_BOOST : 0) };
    matches.set(item.group, [...(matches.get(item.group) ?? []), scored]);
  }
  const groups = [...matches].map(([id, scored]) => ({ id, scored: scored.sort(byScore) }));
  groups.sort((a, b) => b.scored[0].score - a.scored[0].score || ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
  return groups.map(({ id, scored }) =>
    group(id, scored.slice(0, PER_GROUP).map((s) => s.item), Math.max(0, scored.length - PER_GROUP))
  );
}
