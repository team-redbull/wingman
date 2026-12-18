/**
 * New machine config (ADR-0077's 2026-12-18 amendment) as the web shows it:
 * the Butane a new config starts from, the rules day1 checks it by, in a
 * few words each, and the form's own quick name check. Day1 is the
 * authority: its preview answers every rule, and the save checks again.
 */

import type { ButaneRule, NewConfigCheck } from "@/types";

/** What the platform CI fills with each cluster's OpenShift version. */
export const OPENSHIFT_VERSION = "{OPENSHIFT_VERSION}";

/** The Butane a new config starts from: a worker MachineConfig named after it, nothing in it yet. */
export function starterButane(name: string): string {
  return [
    "variant: openshift",
    `version: ${OPENSHIFT_VERSION}`,
    "metadata:",
    `  name: 99-${name || "<name>"}`,
    "  labels:",
    "    machineconfiguration.openshift.io/role: worker",
    "",
  ].join("\n");
}

/** Each rule, as the form's checklist says it, and why in its hint. */
export const RULES: readonly { rule: ButaneRule; label: string; hint: string }[] = [
  { rule: "yaml", label: "YAML", hint: `One YAML mapping once ${OPENSHIFT_VERSION} is filled in.` },
  { rule: "variant", label: "variant: openshift", hint: "A Butane config for OpenShift." },
  { rule: "metadata-name", label: "metadata.name", hint: "The MachineConfig's name, 99-<name> by convention." },
  {
    rule: "version",
    label: `version: ${OPENSHIFT_VERSION}`,
    hint: "Exactly this: the platform CI fills it with each cluster's OpenShift version, so the config follows every cluster that names it.",
  },
];

const NAME = /^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/;

/** The form's quick check of a name, before day1 answers; `null` when it can be one. */
export function nameProblem(name: string): string | null {
  if (!name) return null;
  if (name.length > 253 || !NAME.test(name)) return "Lowercase letters, digits, '-' and '.'";
  return null;
}

/** Whether day1's answer lets the config be saved: a free name, and every rule kept. */
export function canSave(check: NewConfigCheck | undefined): boolean {
  return Boolean(check?.path) && !check?.taken && (check?.name_problems.length ?? 1) === 0 && Boolean(check?.checks.every((c) => c.ok));
}
