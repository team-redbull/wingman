/**
 * Edit cluster's NodePool edits to the cluster file's text (ADR-0075): a
 * NodePool's replicas, a new NodePool copied from another of its logical
 * nodepool, and an empty NodePool deleted. Each keeps every other line byte
 * for byte, and is checked: the result must parse and hold exactly the old
 * values with that one change, else it is `null` and the person edits the
 * text (the panels say so). Day1 checks the edit again (a removed NodePool
 * must be at 0 replicas; an added one must belong to a logical nodepool of
 * the cluster's flavor, be named by the rule and label its zone).
 */

import jsYaml from "js-yaml";
import { indentOf, itemRange, keyLines, load, sorted } from "@/lib/infra-envs";
import { parseInfraEnvName } from "@/lib/node-types";
import { ZONE_LABEL } from "@/lib/zone-labels";

type Entry = Record<string, unknown>;

const isMap = (value: unknown): value is Entry => typeof value === "object" && value !== null && !Array.isArray(value);
const REPLICAS_LINE = /^(\s*(?:-\s+)?replicas:\s*)([^#]*?)(\s+#.*)?$/;

/** The file's `nodepool` list as parsed, each item a map; `null` when the text does not parse. */
function nodepools(content: string): { doc: Entry; pools: Entry[] } | null {
  const doc = load(content);
  if (!doc || !Array.isArray(doc.nodepool)) return null;
  return { doc, pools: doc.nodepool.map((p: unknown) => (isMap(p) ? p : {})) };
}

/** `result` when it parses to `expected`, else `null`. */
function checked(result: string, expected: Entry): string | null {
  const after = load(result);
  return after && JSON.stringify(sorted(after)) === JSON.stringify(sorted(expected)) ? result : null;
}

/** `content` with nodepool `index`'s `replicas` set to `replicas`: its line's value, or a line added below `infraEnvName`. */
export function withReplicas(content: string, index: number, replicas: number): string | null {
  const read = nodepools(content);
  const lines = content.split("\n");
  const range = itemRange(lines, index);
  if (!read || !range || !Number.isInteger(replicas) || replicas < 0) return null;
  const next = [...lines];
  const found = keyLines(lines, range, "replicas");
  if (found) {
    const match = REPLICAS_LINE.exec(lines[found[0]]);
    if (!match || found[1] !== found[0] + 1) return null;
    next[found[0]] = `${match[1]}${replicas}${match[3] ?? ""}`;
  } else {
    const after = keyLines(lines, range, "infraEnvName") ?? keyLines(lines, range, "name");
    if (!after) return null;
    next.splice(after[1], 0, `${" ".repeat(range.keys)}replicas: ${replicas}`);
  }
  const expected = structuredClone(read.doc);
  (expected.nodepool as Entry[])[index] = { ...read.pools[index], replicas };
  return checked(next.join("\n"), expected);
}

/** `content` without nodepool `index`: its lines removed. `null` when it is the file's last NodePool. */
export function withoutNodepool(content: string, index: number): string | null {
  const read = nodepools(content);
  const lines = content.split("\n");
  const range = itemRange(lines, index);
  if (!read || !range || read.pools.length < 2) return null;
  const next = [...lines.slice(0, range.start), ...lines.slice(range.end)];
  const expected = structuredClone(read.doc);
  expected.nodepool = read.pools.filter((_, i) => i !== index);
  return checked(next.join("\n"), expected);
}

/** What a new NodePool takes from the one it copies: its name, InfraEnv, replicas and zone. */
export interface NewNodePool {
  name: string;
  infraEnv: string;
  replicas: number;
  /** Its zone: the convention's from the InfraEnv's name, or a split InfraEnv's zone by Agent label (ADR-0073). */
  zone: string | null;
  /** A zone of an InfraEnv split by its Agents' zone labels: its NodePool selects that zone's Agents. */
  byAgentLabel?: boolean;
}

/**
 * The new NodePool as a copy of `source` (the logical nodepool's one
 * configuration): its name, InfraEnv and replicas; its Nodes labelled with its
 * zone where its InfraEnv names one (ADR-0072), or the split zone's selector
 * and label; never the InfraEnvs the source also draws from.
 */
export function copiedEntry(source: Entry, pool: NewNodePool): Entry {
  const entry: Entry = { ...structuredClone(source), name: pool.name, infraEnvName: pool.infraEnv, replicas: pool.replicas };
  delete entry.additionalInfraEnvNames;
  delete entry.matchAgentLabels;
  const labels: Entry = isMap(entry.nodeLabels) ? { ...entry.nodeLabels } : {};
  delete labels[ZONE_LABEL];
  const zone = parseInfraEnvName(pool.infraEnv)?.zone ?? (pool.byAgentLabel ? pool.zone : null);
  if (zone) labels[ZONE_LABEL] = zone;
  if (pool.byAgentLabel && pool.zone) entry.matchAgentLabels = { [ZONE_LABEL]: pool.zone };
  if (Object.keys(labels).length > 0) entry.nodeLabels = labels;
  else delete entry.nodeLabels;
  return entry;
}

/**
 * `content` with a new NodePool after the last one, a copy of nodepool
 * `from` ({@link copiedEntry}), written as YAML at the list's indentation.
 */
export function withNodepoolFrom(content: string, from: number, pool: NewNodePool): string | null {
  const read = nodepools(content);
  const lines = content.split("\n");
  const last = read ? itemRange(lines, read.pools.length - 1) : null;
  if (!read || !last || !read.pools[from]) return null;
  const entry = copiedEntry(read.pools[from], pool);
  const dash = " ".repeat(indentOf(lines[last.start]));
  const text = jsYaml.dump([entry], { lineWidth: -1, noRefs: true }).trimEnd().split("\n").map((line) => `${dash}${line}`);
  const next = [...lines.slice(0, last.end), ...text, ...lines.slice(last.end)];
  const expected = structuredClone(read.doc);
  expected.nodepool = [...read.pools, entry];
  return checked(next.join("\n"), expected);
}
