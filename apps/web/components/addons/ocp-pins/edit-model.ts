/**
 * Edit add-on's OCP versions (ADR-0043's 2026-12-04 amendment): the add-on's
 * pins added, changed and removed in Edit add-on's one merge request. An
 * existing pin has a draft here only once it is touched; new pins are rows,
 * as New add-on's. Only what changes is sent, as `ocp_versions` of
 * `PUT /api/day2/addons/{team}/{addon}`, guarded by the body's
 * `last_commit_id` (the commit the add-on was read at).
 */

import { changeBody, draftChangeProblem, draftChanges, draftOf, draftsProblem, pinBody, sortedPins, type PinDraft, type PinRow } from "./model";
import type { AddonOcpVersion, OcpVersionsBody, PinChangeItem } from "@/types/day2";

/** An existing pin as Edit add-on holds it: its draft, and whether it goes in this MR. */
export interface ExistingPinDraft extends PinDraft {
  removed: boolean;
}

/** What Edit add-on does to the add-on's pins. */
export interface PinsEdit {
  /** The existing pins the person touched, by version. */
  existing: Readonly<Record<string, ExistingPinDraft>>;
  /** New pins. */
  added: readonly PinRow[];
}

export const NO_PIN_EDITS: PinsEdit = { existing: {}, added: [] };

/** `pin`'s draft in `edit`: as touched, else the pin as read. */
export function existingDraft(edit: PinsEdit, pin: AddonOcpVersion): ExistingPinDraft {
  return edit.existing[pin.version] ?? { ...draftOf(pin), removed: false };
}

/** `edit` with the draft of the pin for `version` replaced. */
export function withExisting(edit: PinsEdit, version: string, draft: ExistingPinDraft): PinsEdit {
  return { ...edit, existing: { ...edit.existing, [version]: draft } };
}

/** What changes in `pin`, as `change` sends it, or `null`. */
function changeItem(pin: AddonOcpVersion, draft: PinDraft): PinChangeItem | null {
  if (!draftChanges(pin, draft)) return null;
  const body = changeBody(pin, draft);
  const item: PinChangeItem = { version: pin.version };
  if (body.target_revision !== undefined) item.target_revision = body.target_revision;
  if (body.values !== undefined) item.values = body.values;
  return item;
}

/** The pins Edit add-on keeps and changes, oldest first. */
function changedPins(pins: readonly AddonOcpVersion[], edit: PinsEdit): PinChangeItem[] {
  return sortedPins(pins).flatMap((pin) => {
    const draft = edit.existing[pin.version];
    const item = draft && !draft.removed ? changeItem(pin, draft) : null;
    return item ? [item] : [];
  });
}

/** The versions whose pin goes, oldest first. */
function removedPins(pins: readonly AddonOcpVersion[], edit: PinsEdit): string[] {
  return sortedPins(pins)
    .filter((pin) => edit.existing[pin.version]?.removed)
    .map((pin) => pin.version);
}

/** `ocp_versions` of Edit add-on's body, each list only when it has one; `null` when no pin changes. */
export function pinsBody(pins: readonly AddonOcpVersion[], edit: PinsEdit): OcpVersionsBody | null {
  const add = edit.added.map(pinBody);
  const change = changedPins(pins, edit);
  const remove = removedPins(pins, edit);
  if (add.length + change.length + remove.length === 0) return null;
  return {
    ...(add.length > 0 ? { add } : {}),
    ...(change.length > 0 ? { change } : {}),
    ...(remove.length > 0 ? { remove } : {}),
  };
}

/**
 * Why Edit add-on's pins cannot be sent, or `null`: each kept pin's problem
 * (a removed one has none), then each new one's, a version the add-on has
 * pinned already included (even one removed here: change it instead).
 */
export function pinsProblem(pins: readonly AddonOcpVersion[], edit: PinsEdit): string | null {
  for (const pin of sortedPins(pins)) {
    const draft = edit.existing[pin.version];
    const problem = draft && !draft.removed ? draftChangeProblem(pin, draft) : null;
    if (problem) return `OCP ${pin.version}: ${problem}`;
  }
  return draftsProblem(
    edit.added,
    pins.map((p) => p.version),
    "New pin",
  );
}

/** The section's one line: the pins as read, or what this edit does to them. */
export function pinsSummary(pins: readonly AddonOcpVersion[], edit: PinsEdit): string {
  const counts = [
    [changedPins(pins, edit).length, "changed"],
    [removedPins(pins, edit).length, "removed"],
    [edit.added.length, "new"],
  ] as const;
  const done = counts.filter(([n]) => n > 0).map(([n, what]) => `${n} ${what}`);
  if (done.length > 0) return `${pins.length} pin${pins.length === 1 ? "" : "s"} · ${done.join(", ")} in this merge request`;
  if (pins.length === 0) return "None: every OCP version gets the add-on's revision";
  return sortedPins(pins)
    .map((p) => `${p.version}: ${p.target_revision ?? "values only"}`)
    .join(" · ");
}
