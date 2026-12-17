/**
 * The flavor editor's node types (ADR-0072's 2026-12-03 amendment): the
 * fleet's fixed, site-free list, `<flavor>-<mtl|kv<cpu>>`. Two reads make it:
 * the MCEs' InfraEnvs (`GET /node-types`: each MCE's hub, else the day1 repo's
 * cluster files) and server-scan's servers, every one named
 * `ocp-<flavor>-<size>-<site>-<serial>` (`GET /node-types/servers`). Each node
 * type says where it exists: the sites server-scan has servers of it at, how
 * many herzi could install there, and the MCEs that have it. A node type not
 * in the list may be typed when it follows the convention's node-type
 * grammar; a name off the convention (an InfraEnv per hardware type, from
 * before it) is offered only where the fleet read lists it.
 */

import { isNodeTypeName, parseInfraEnvName, sizeLabel } from "@/lib/node-types";
import { plural } from "@/lib/utils";
import type { FleetNodeType, NodeTypeServers, ServerSupply } from "@/types";

/** One node type of the fleet, and where it exists. */
export interface FleetChoice {
  name: string;
  /** The MCEs that have it (their hubs, else the day1 repo's cluster files); none: only server-scan has it. */
  mces: string[];
  /** A hub listed it; `false` when only the day1 repo names it, or no MCE has it. */
  confirmed: boolean;
  /** server-scan's servers of it, by site (none until it is read). */
  sites: NodeTypeServers[];
}

/** What a description may say: which reads answered. */
export interface Read {
  /** `GET /node-types` answered: a node type with no MCE has none. */
  fleet: boolean;
  /** server-scan was read: a node type with no site has no server there. */
  servers: boolean;
}

/** The two reads as one list, by name: every node type an MCE has or server-scan has servers of. */
export function fleetChoices(fleet: readonly FleetNodeType[] | null | undefined, supply: ServerSupply | null | undefined): FleetChoice[] {
  const byName = new Map<string, FleetChoice>();
  const choice = (name: string) => {
    const found = byName.get(name) ?? { name, mces: [], confirmed: false, sites: [] };
    byName.set(name, found);
    return found;
  };
  for (const type of fleet ?? []) Object.assign(choice(type.name), { mces: [...type.mces], confirmed: type.confirmed });
  for (const servers of supply?.read ? supply.node_types : []) choice(servers.node_type).sites.push(servers);
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** `bare metal`, `VM · 32 vCPU`; `null` off the convention. */
const sizeOf = (name: string): string | null => (isNodeTypeName(name) ? sizeLabel(name.split("-")[1]) : null);

/** `site1: 20 servers, 7 to install`, and how many need a fix first when some do. */
function siteText(servers: Pick<NodeTypeServers, "total" | "ready" | "needs_fix">, where: string): string {
  const fix = servers.needs_fix > 0 ? `, ${servers.needs_fix} ${servers.needs_fix === 1 ? "needs" : "need"} a fix` : "";
  return `${where}: ${plural(servers.total, "server")}, ${servers.ready} to install${fix}`;
}

/** Each site's servers, or, at three sites or more, their sum. */
function sitesText(sites: readonly NodeTypeServers[]): string[] {
  if (sites.length <= 2) return sites.map((s) => siteText(s, s.site));
  const sum = (key: "total" | "ready" | "needs_fix") => sites.reduce((n, s) => n + s[key], 0);
  return [siteText({ total: sum("total"), ready: sum("ready"), needs_fix: sum("needs_fix") }, `${sites.length} sites`)];
}

/**
 * A node type in the convention's words, for the picker: bare metal or a VM's
 * vCPUs (off the convention: one InfraEnv), the sites server-scan has servers
 * of it at, the MCEs that have it, and "from the day1 repo" when no hub listed
 * it. Never "0 servers" when server-scan was not read.
 */
export function describeChoice(choice: FleetChoice, read: Read): string {
  const size = sizeOf(choice.name);
  const parts = [size ?? "one InfraEnv, off the naming convention"];
  if (size && choice.sites.length > 0) parts.push(...sitesText(choice.sites));
  else if (size && read.servers) parts.push("no server in server-scan yet");
  if (choice.mces.length > 0) {
    parts.push(choice.mces.length === 1 ? `on ${choice.mces[0]}` : `on ${choice.mces.length} MCEs`);
    if (!choice.confirmed) parts.push("from the day1 repo");
  } else if (read.fleet) {
    parts.push("on no MCE yet");
  }
  return parts.join(" · ");
}

/** What a name the list lacks gives when typed: one of the convention is taken, any other refused and why. */
export interface Typed {
  allowed: boolean;
  description: string;
}

/**
 * A typed node type: one of the convention's grammar (`c220-kv4`) is a preset
 * the fleet does not have yet; an InfraEnv's name (`c220-kv4-az1`) is refused
 * for its node type; any other name off the convention is refused, since only
 * the fleet's list may give one. `null` for nothing typed.
 */
export function typedChoice(name: string): Typed | null {
  if (!name) return null;
  const size = sizeOf(name);
  if (size) return { allowed: true, description: `Not in the fleet yet: ${size}, a NodePool per zone of the chosen MCE` };
  const zoned = parseInfraEnvName(name);
  if (zoned?.zone) {
    const type = `${zoned.flavor}-${zoned.size}`;
    return { allowed: false, description: `An InfraEnv, node type ${type} in ${zoned.zone}: preset ${type}` };
  }
  return {
    allowed: false,
    description: "Off the naming convention <flavor>-<mtl|kv<cpu>>, like c200-mtl: only one the fleet lists may be off it",
  };
}

/** Why server-scan's counts are missing, once under the field; `null` when they were read. */
export function serversUnread(supply: ServerSupply | null | undefined, failed: boolean): string | null {
  if (failed) return "server-scan's servers could not be read, so no node type says how many a site has.";
  if (!supply || supply.read) return null;
  return `server-scan's servers are not counted: ${supply.detail ?? "server-scan was not read"}`;
}
