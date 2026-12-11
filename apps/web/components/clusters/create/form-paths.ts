/**
 * The create form's template inputs by path (flavors v2 §2): the inputs day1's
 * locks know by name, the value at a path like `nodepools[1].configs`, and
 * every field the form draws.
 */

import { isMirrorInput } from "@/lib/image-mirrors";
import type { TemplateField } from "@/types";

/** The template inputs day1's locks know by name (`wingman_day1.domain.locks.LOCKABLE`). */
export const NODEPOOLS = "nodepools";
export const CONFIGS = "configs";
export const OWNER_INPUTS: readonly string[] = ["owner_merkaz", "owner_anaf", "owner_mador"];

export const isMap = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// ── Paths (§2) ────────────────────────────────────────────────────────────────

type Segment = string | number;

/** `nodepools[1].configs` → `["nodepools", 1, "configs"]`; `null` when it is not a path of §2 (no `[*]`). */
function pathSegments(path: string): Segment[] | null {
  const head = /^[A-Za-z_][A-Za-z0-9_]*/.exec(path);
  if (!head) return null;
  const segments: Segment[] = [head[0]];
  let rest = path.slice(head[0].length);
  while (rest) {
    const step = /^(?:\.([A-Za-z_][A-Za-z0-9_]*)|\[(0|[1-9][0-9]{0,2})\])/.exec(rest);
    if (!step) return null;
    segments.push(step[1] ?? Number(step[2]));
    rest = rest.slice(step[0].length);
  }
  return segments;
}

/** The value at `path`; `undefined` when the path is missing (or not a path). */
export function lookup(root: unknown, path: string): unknown {
  const segments = pathSegments(path);
  if (!segments) return undefined;
  let node: unknown = root;
  for (const segment of segments) {
    if (typeof segment === "number" ? !Array.isArray(node) : !isMap(node)) return undefined;
    node = (node as Record<string | number, unknown>)[segment];
    if (node === undefined) return undefined;
  }
  return node;
}

/** `root` with `value` at `path`, where every parent already exists; `root` unchanged otherwise. */
export function assignExisting(root: Record<string, unknown>, path: string, value: unknown): Record<string, unknown> {
  const segments = pathSegments(path);
  if (!segments) return root;
  const put = (node: unknown, rest: Segment[]): unknown => {
    const [segment, ...tail] = rest;
    if (typeof segment === "number") {
      if (!Array.isArray(node) || segment >= node.length) return node;
      return node.map((item, i) => (i === segment ? (tail.length ? put(item, tail) : value) : item));
    }
    if (!isMap(node)) return node;
    if (tail.length === 0) return { ...node, [segment]: value };
    return segment in node ? { ...node, [segment]: put(node[segment], tail) } : node;
  };
  return put(root, segments) as Record<string, unknown>;
}

export const nodepoolConfigsPath = (index: number) => `${NODEPOOLS}[${index}].${CONFIGS}`;

/** `nodepools[<i>].configs`: a field the form draws with the machine-config picker. */
export function isConfigsPath(path: string): boolean {
  return /^nodepools\[\d+\]\.configs$/.test(path);
}

// ── The fields the form draws ─────────────────────────────────────────────────

/**
 * Every field the form draws, by template-input path; config lists and the
 * image mirrors are one field each (their entries are their editor's).
 */
export function fieldPaths(schema: TemplateField[], values: Record<string, unknown>, prefix = ""): Set<string> {
  const paths = new Set<string>();
  for (const field of schema) {
    const path = prefix ? `${prefix}.${field.name}` : field.name;
    paths.add(path);
    const value = values[field.name];
    if (field.type === "list" && field.fields?.length && Array.isArray(value) && !isConfigsPath(path) && !isMirrorInput(path)) {
      value.forEach((item, i) => {
        if (isMap(item)) for (const sub of fieldPaths(field.fields!, item, `${path}[${i}]`)) paths.add(sub);
      });
    }
  }
  return paths;
}
