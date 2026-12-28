/**
 * Adding a node to an MCE or a seed (ADR-0082): which servers a search shows,
 * and the install disk's form. The disk is wiped and the workflow has no
 * default for it, so nothing here suggests one.
 */

import { searchWords } from "@/lib/inventory/infra-env-search";
import type { AddMceNode, BondMode, NodeCandidate } from "@/types";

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

/** Those offered first, one whose site is unknown after the others. */
const rank = (s: NodeCandidate) => (s.reason !== null ? 2 : Number(s.site === null));

/** The servers a search shows: every word in the name or the hardware; those offered first, then by name. */
export function shownServers(servers: readonly NodeCandidate[], query: string): NodeCandidate[] {
  const words = searchWords(query);
  const text = (s: NodeCandidate) => [s.name, s.vendor, s.model].filter(Boolean).join(" ").toLowerCase();
  return servers
    .filter((s) => words.every((word) => text(s).includes(word)))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, "en", { numeric: true }));
}

/** The body to send, or `null` until a server is picked and the disk is one the installer takes. */
export function nodeRequest(server: string | null, disk: string, bond: BondMode): AddMceNode | null {
  if (server === null || diskProblem(disk) !== null) return null;
  return { server_name: server, root_device: disk.trim(), ...(bond === DEFAULT_BOND ? {} : { bond_mode: bond }) };
}
