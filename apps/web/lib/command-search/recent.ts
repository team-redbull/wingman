/**
 * The items Search opened last, newest first: a per-browser convenience in
 * localStorage (ids only, resolved against what the signed-in role may open
 * now, so nothing an admin opened shows to a viewer on the same browser).
 * Storage may be missing or refuse: then there is no recent list.
 */

export const RECENT_STORAGE_KEY = "wingman-search-recent";
const KEPT = 8;

/** The ids kept, newest first; none when nothing is stored, it is not a list of ids, or storage refuses. */
export function readRecent(storage: Pick<Storage, "getItem"> | undefined): string[] {
  try {
    const stored: unknown = JSON.parse(storage?.getItem(RECENT_STORAGE_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string").slice(0, KEPT) : [];
  } catch {
    return [];
  }
}

/** `id` first, once, the oldest dropped past `KEPT`; the list as kept (unchanged where storage refuses). */
export function rememberRecent(storage: Pick<Storage, "getItem" | "setItem"> | undefined, id: string): string[] {
  const next = [id, ...readRecent(storage).filter((kept) => kept !== id)].slice(0, KEPT);
  try {
    storage?.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // A private window or a full storage: this visit has no recent list
  }
  return next;
}
