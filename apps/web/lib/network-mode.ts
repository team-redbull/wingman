/**
 * The top bar's network switch and mode line (ADR-0081), as plain data:
 * which networks the switch offers, and how the one shown is said in a few
 * words, with the rest in its hint.
 */

import { startedAgo } from "@/lib/inventory/runs";
import type { NetworkBoard, NetworkImport } from "@/types";

/** One entry of the switch: this network (`network: null`) or an imported one. */
export interface SwitchEntry {
  network: string | null;
  label: string;
}

/** This network's label: its `NETWORK_NAME`, or a plain word when it has none. */
export function localLabel(board: NetworkBoard | undefined): string {
  return board?.network ?? "This network";
}

/**
 * The switch's entries, this network first: every imported network, and the
 * one shown even when its copy is gone (so it can be left). Empty when there
 * is nothing to switch to: the switch is not drawn.
 */
export function switchEntries(board: NetworkBoard | undefined, shown: string | null): SwitchEntry[] {
  const others = (board?.imports ?? []).filter((i) => i.imported || i.network === shown).map((i) => i.network);
  if (shown !== null && !others.includes(shown)) others.push(shown);
  if (others.length === 0) return [];
  return [{ network: null, label: localLabel(board) }, ...others.map((network) => ({ network, label: network }))];
}

/** The import of `network`, if this Wingman has one. */
export function importOf(board: NetworkBoard | undefined, network: string): NetworkImport | null {
  return board?.imports.find((i) => i.network === network) ?? null;
}

/** The mode line's tone: a warning when the copy shown is stale, failed, missing or unknown. */
export function modeWarns(found: NetworkImport | null): boolean {
  return found === null || !found.imported || !found.ok || found.stale;
}

/** `network2 · read-only · synced 4 min ago`: the mode in a few words. */
export function modeLine(network: string, found: NetworkImport | null, now: number): string {
  return `${network} · read-only · ${syncText(found, now)}`;
}

function syncText(found: NetworkImport | null, now: number): string {
  if (found === null) return "not imported here";
  if (!found.imported || !found.last_success_at) return "not imported yet";
  return `synced ${startedAgo(Date.parse(found.last_success_at), now)}`;
}

/** The mode's details, one line each, for its hint (the line names the sync time on a wide screen only). */
export function modeHint(
  network: string,
  found: NetworkImport | null,
  format: (iso: string) => string,
  now: number
): string[] {
  if (found === null) return [`This Wingman does not import ${network}.`];
  const lines = [`A read-only copy of ${network}'s Wingman, imported over the metrics bridge.`];
  if (found.generated_at) lines.push(`Built there ${format(found.generated_at)}`);
  if (found.last_success_at) {
    lines.push(`Last import ${format(found.last_success_at)}, ${startedAgo(Date.parse(found.last_success_at), now)}`);
  } else lines.push("No import has arrived since this Wingman started.");
  if (found.stale) lines.push("Stale: no import for longer than expected.");
  if (!found.ok && found.error) lines.push(`Last try failed: ${found.error}`);
  return lines;
}
