/**
 * Adding nodes to an MCE or a seed (ADR-0082): which servers a search shows,
 * the types and zones the pool can pick from, and the install disk's form. The disk is wiped and the workflow has no
 * default for it, so nothing here suggests one.
 */

import { searchWords } from "@/lib/inventory/infra-env-search";
import { MAX_SERVERS } from "@/lib/inventory/start";
import type { AddMceNodes, BondMode, NodeCandidate } from "@/types";

export const BOND_MODES: readonly BondMode[] = ["802.3ad", "active-backup"];
export const DEFAULT_BOND: BondMode = "802.3ad";

/** The two forms the installer takes, as day1 checks them; `/dev/disk` alone is the folder of the links. */
const BY_NAME = /^\/dev\/(?!disk$)[A-Za-z0-9_-]+$/;
const BY_PATH = /^\/dev\/disk\/by-path\/[A-Za-z0-9._:+-]+$/;

/** Why the typed disk is not one the installer takes, or `null`. */
export function diskProblem(typed: string): string | null {
  const disk = typed.trim();
  return BY_NAME.test(disk) || BY_PATH.test(disk) ? null : "The installer takes only /dev/<name> or /dev/disk/by-path/<ID_PATH>.";
}

/**
 * What a server's row says under its name: why it is not offered, or that its
 * name gives no site. day1 offers such a server at every site, so only a
 * person knows whether it stands at the MCE's.
 */
export function serverNote(server: NodeCandidate, site: string): string | null {
  return server.reason ?? (server.site === null ? `Its name gives no site: check that it is at ${site}.` : null);
}

const byName = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

/** Those offered first, one whose site is unknown after the others. */
const rank = (s: NodeCandidate) => (s.reason !== null ? 2 : Number(s.site === null));

/** The servers a search shows: every word in the name, the zone or the hardware; those offered first, then by name. */
export function shownServers(servers: readonly NodeCandidate[], query: string): NodeCandidate[] {
  const words = searchWords(query);
  const text = (s: NodeCandidate) => [s.name, s.zone, s.vendor, s.model].filter(Boolean).join(" ").toLowerCase();
  return servers
    .filter((s) => words.every((word) => text(s).includes(word)))
    .sort((a, b) => rank(a) - rank(b) || byName(a.name, b.name));
}

/** The free servers of one type: how many can be picked, in each zone, and with none. */
export interface ServerPool {
  type: string;
  ready: number;
  zones: { zone: string; ready: number }[];
  noZone: number;
}

/** What the pool can pick from: the types of the servers offered, by name, each with its zones in order. */
export function serverPools(servers: readonly NodeCandidate[]): ServerPool[] {
  const offered = servers.filter((s) => s.reason === null && s.server_type !== null);
  const types = [...new Set(offered.map((s) => s.server_type as string))].sort(byName);
  return types.map((type) => {
    const mine = offered.filter((s) => s.server_type === type);
    const zones = [...new Set(mine.flatMap((s) => (s.zone === null ? [] : [s.zone])))].sort(byName);
    return {
      type,
      ready: mine.length,
      zones: zones.map((zone) => ({ zone, ready: mine.filter((s) => s.zone === zone).length })),
      noZone: mine.filter((s) => s.zone === null).length,
    };
  });
}

/** How many the pool can pick in a zone, or in any (`null`). */
export function readyIn(pool: ServerPool, zone: string | null): number {
  return zone === null ? pool.ready : (pool.zones.find((z) => z.zone === zone)?.ready ?? 0);
}

/** Which servers: those named, or a pick; `null` until the choice is one day1 accepts. */
export type NodeChoice = { server_names: string[] } | { server_type: string; zone?: string; count: number };

export const namedChoice = (names: string[]): NodeChoice | null =>
  names.length >= 1 && names.length <= MAX_SERVERS ? { server_names: names } : null;

export function pickChoice(pool: ServerPool | null, zone: string | null, count: number): NodeChoice | null {
  if (pool === null || !Number.isInteger(count) || count < 1 || count > Math.min(MAX_SERVERS, readyIn(pool, zone))) return null;
  return { server_type: pool.type, ...(zone === null ? {} : { zone }), count };
}

/** How many servers a choice adds. */
export const choiceSize = (choice: NodeChoice | null): number =>
  choice === null ? 0 : "server_names" in choice ? choice.server_names.length : choice.count;

/** The button's words: the one server by name, else how many. */
export function addLabel(choice: NodeChoice | null): string {
  if (choice === null) return "Add nodes";
  if ("server_names" in choice && choice.server_names.length === 1) return `Add ${choice.server_names[0]}`;
  const size = choiceSize(choice);
  return `Add ${size} ${size === 1 ? "server" : "servers"}`;
}

/** What the install does to the disk; on several servers it is the same path on each. */
export const wipedNote = (size: number): string =>
  size > 1 ? `Everything on this disk is wiped, on each of the ${size} servers: all must have it at this path.` : "Everything on this disk is wiped.";

/** The body to send, or `null` until the servers are chosen and the disk is one the installer takes. */
export function nodesRequest(choice: NodeChoice | null, disk: string, bond: BondMode): AddMceNodes | null {
  if (choice === null || diskProblem(disk) !== null) return null;
  return { ...choice, root_device: disk.trim(), ...(bond === DEFAULT_BOND ? {} : { bond_mode: bond }) };
}
