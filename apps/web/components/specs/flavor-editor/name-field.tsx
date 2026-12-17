"use client";

import { SUFFIX_INPUT } from "@/lib/nodepool-names";
import { cn } from "@/lib/utils";
import { inputCls, ValueField } from "./controls";
import { nodepoolPath, setNodepoolValue, type FlavorDraft } from "./model";
import { poolName } from "./pool-names";

type Update = (change: (draft: FlavorDraft) => FlavorDraft) => void;

/**
 * A nodepool's **Name** (ADR-0075): required and unique in the flavor
 * (`pool-names.ts` says why one is not, among the draft's issues). It
 * names the logical nodepool on every cluster: its NodePools are
 * `<node type>-<zone>-<name>`, whatever node types and zones the cluster
 * picks. A cluster never adds a nodepool of its own: a new one is a flavor
 * change.
 */
export function NameField({ index, draft, update, problems }: {
  index: number;
  draft: FlavorDraft;
  update: Update;
  problems: (path: string, options?: { deeper?: boolean }) => string[];
}) {
  const path = nodepoolPath(index, SUFFIX_INPUT);
  const name = poolName(draft, index);
  return (
    <ValueField
      path={path}
      label="Name"
      empty={!name}
      problems={problems(path)}
      hint={<>Every cluster&apos;s NodePools of this nodepool are named <span className="font-mono">&lt;node type&gt;-&lt;zone&gt;-{name || "<name>"}</span>.</>}
    >
      {({ inputId, describedBy, invalid }) => (
        <input
          id={inputId}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          aria-required
          className={cn(inputCls, "max-w-xs font-mono text-[13px]")}
          placeholder="e.g. primary"
          autoComplete="off"
          spellCheck={false}
          value={name}
          onChange={(e) => update((d) => setNodepoolValue(d, index, SUFFIX_INPUT, e.target.value.trim() || undefined))}
          data-testid={`nodepool-${index}-pool-name`}
        />
      )}
    </ValueField>
  );
}
