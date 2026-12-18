/**
 * Platform policies (ADR-0076) as the web shows and edits them: the form a
 * New policy fills, the document it sends, and the few words a policy's
 * status is said in. Day1 is the authority: these checks only give the form
 * instant feedback; every problem day1 returns is still shown.
 */

import { plural } from "@/lib/utils";
import type { PolicyDocument, PolicyMeasure, PolicyStatus } from "@/types";

export type PolicyKindChoice = "limit" | "replace";
export type SwapChoice = "machine-config" | "network-config";

/** A New or Edit policy form, as typed. */
export interface PolicyForm {
  name: string;
  description: string;
  kind: PolicyKindChoice;
  measure: PolicyMeasure;
  /** The maximum as typed. */
  max: string;
  swap: SwapChoice;
  from: string;
  to: string;
  fromHardware: string[];
  toHardware: string;
  /** `YYYY-MM-DD`, or empty for none. */
  deadline: string;
}

export const MEASURES: readonly { value: PolicyMeasure; label: string; unit: string; subject: string; hint: string }[] = [
  { value: "cluster-nodes", label: "Cluster nodes", unit: "nodes", subject: "cluster", hint: "Every NodePool's replicas in a cluster file, summed" },
  { value: "mce-servers", label: "MCE servers", unit: "servers", subject: "MCE", hint: "The servers server-scan registers to the MCE" },
];

export const measureOf = (value: PolicyMeasure) => MEASURES.find((m) => m.value === value) ?? MEASURES[0];

export const EMPTY_FORM: PolicyForm = {
  name: "",
  description: "",
  kind: "limit",
  measure: "cluster-nodes",
  max: "",
  swap: "machine-config",
  from: "",
  to: "",
  fromHardware: [],
  toHardware: "",
  deadline: "",
};

const LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_LIMIT = 100_000;

/** The form of a stored policy, to edit it. */
export function formOf(doc: PolicyDocument): PolicyForm {
  const { limit, replace } = doc.spec;
  return {
    ...EMPTY_FORM,
    name: doc.metadata.name,
    description: doc.metadata.description ?? "",
    kind: limit ? "limit" : "replace",
    measure: limit?.measure ?? EMPTY_FORM.measure,
    max: limit ? String(limit.max) : "",
    swap: replace?.networkConfig ? "network-config" : "machine-config",
    from: replace?.machineConfig?.from ?? "",
    to: replace?.machineConfig?.to ?? "",
    fromHardware: replace?.networkConfig?.fromHardware ?? [],
    toHardware: replace?.networkConfig?.toHardware ?? "",
    deadline: replace?.deadline ?? "",
  };
}

/** The maximum typed, when it is one day1 takes. */
export function maxOf(form: PolicyForm): number | null {
  const n = Number(form.max);
  return /^\d+$/.test(form.max.trim()) && n >= 1 && n <= MAX_LIMIT ? n : null;
}

/** What is still missing or wrong in the form, one line each; empty when it can be sent. */
export function formProblems(form: PolicyForm): string[] {
  const problems: string[] = [];
  if (!LABEL.test(form.name) || form.name.length > 63) problems.push("Name: lowercase letters, digits and '-'");
  if (form.kind === "limit") {
    if (maxOf(form) === null) problems.push(`Maximum: a whole number, 1 to ${MAX_LIMIT}`);
    return problems;
  }
  if (form.swap === "machine-config") {
    if (!form.from || !form.to) problems.push("Pick the config replaced and the one replacing it");
    else if (form.from === form.to) problems.push("From and To are the same config");
  } else {
    if (form.fromHardware.length === 0 || !form.toHardware) problems.push("Pick the hardware types replaced and the one replacing them");
    else if (form.fromHardware.includes(form.toHardware)) problems.push(`${form.toHardware} is both replaced and replacing`);
  }
  if (form.deadline && !DATE.test(form.deadline)) problems.push("Deadline: a date");
  return problems;
}

/** The document the form sends; `null` while it has problems. */
export function documentOf(form: PolicyForm): PolicyDocument | null {
  if (formProblems(form).length > 0) return null;
  const metadata = { name: form.name, ...(form.description.trim() ? { description: form.description.trim() } : {}) };
  const base = { apiVersion: "wingman.io/v1", kind: "Policy", metadata } as const;
  if (form.kind === "limit") return { ...base, spec: { limit: { measure: form.measure, max: maxOf(form) ?? 0 } } };
  const deadline = form.deadline ? { deadline: form.deadline } : {};
  const swap =
    form.swap === "machine-config"
      ? { machineConfig: { from: form.from, to: form.to } }
      : { networkConfig: { fromHardware: form.fromHardware, toHardware: form.toHardware } };
  return { ...base, spec: { replace: { ...swap, ...deadline } } };
}

/** What a replacement replaces, in a few words: the config, or the hardware types. */
export function sourceOf(doc: PolicyDocument): string {
  const replace = doc.spec.replace;
  return replace?.machineConfig?.from ?? replace?.networkConfig?.fromHardware.join(", ") ?? "";
}

/** What replaces it. */
export function targetOf(doc: PolicyDocument): string {
  const replace = doc.spec.replace;
  return replace?.machineConfig?.to ?? replace?.networkConfig?.toHardware ?? "";
}

/** A network-config replacement: riskier, Wingman cannot check the template fits the NICs. */
export const isNetworkSwap = (doc: PolicyDocument | null): boolean => Boolean(doc?.spec.replace?.networkConfig);

export type Tone = "quiet" | "warning" | "unknown" | "done";

/**
 * A policy's status, short: `1 over`, `none over`, `17 clusters left` (still
 * on `from`), `unmeasured`; `done` for a replacement nothing uses the `from`
 * of any more (ADR-0077), which Retire deletes with its old config.
 */
export function statusOf(status: PolicyStatus): { text: string; tone: Tone } {
  if (!status.policy) return { text: "does not load", tone: "warning" };
  if (status.kind === "limit") {
    if (status.unmeasured) return { text: "unmeasured", tone: "unknown" };
    return status.over.length > 0 ? { text: `${status.over.length} over`, tone: "warning" } : { text: "none over", tone: "quiet" };
  }
  if (status.retirement?.done) return { text: "done", tone: "done" };
  const n = status.on_from.length;
  if (n === 0) return { text: "none left", tone: "quiet" };
  return { text: `${plural(n, "cluster")} left`, tone: status.overdue ? "warning" : "quiet" };
}

/** An MCE over an `mce-servers` limit: its servers, the tightest maximum it is over, and the policies. */
export interface McOver {
  count: number;
  max: number;
  policies: string[];
}

/** Each MCE over an `mce-servers` limit, by name (the Customer MCEs page shows it). */
export function mcesOver(policies: readonly PolicyStatus[]): Map<string, McOver> {
  const found = new Map<string, McOver>();
  for (const status of policies) {
    const limit = status.policy?.spec.limit;
    if (!limit || limit.measure !== "mce-servers") continue;
    for (const over of status.over) {
      const was = found.get(over.name);
      found.set(over.name, {
        count: over.count,
        max: was ? Math.min(was.max, limit.max) : limit.max,
        policies: [...(was?.policies ?? []), status.name],
      });
    }
  }
  return found;
}

/** A limit's effect, as the preview says it: "3 clusters are over 40 today: kept, and they cannot grow." */
export function limitEffect(status: PolicyStatus, max: number, measure: PolicyMeasure): string {
  const { subject } = measureOf(measure);
  if (status.unmeasured) return `Not measured now: ${status.unmeasured}.`;
  const n = status.over.length;
  if (n === 0) return `No ${subject} is over ${max} today.`;
  const which = n === 1 ? `1 ${subject} is` : `${n} ${subject === "MCE" ? "MCEs" : "clusters"} are`;
  return `${which} over ${max} today: kept, and ${n === 1 ? "it cannot" : "they cannot"} grow.`;
}

/** A replacement's effect, as the preview says it. */
export function replaceEffect(status: PolicyStatus): string {
  const n = status.on_from.length;
  const flavored = status.on_from.filter((c) => c.flavor).length;
  if (n === 0) return "No cluster lists it today: new ones get the replacement at once.";
  const through = flavored > 0 ? ` (${flavored} through ${flavored === 1 ? "its flavor" : "their flavors"})` : "";
  return `${plural(n, "cluster")} list${n === 1 ? "s" : ""} it today${through}: each swaps it with its next change that rolls the NodePool.`;
}
