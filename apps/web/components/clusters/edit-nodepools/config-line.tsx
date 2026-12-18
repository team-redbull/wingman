"use client";

import { Gauge, Lock, Tag } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { POLICIES } from "@/lib/nodepool-policy";
import { cn } from "@/lib/utils";
import type { ConfigChip } from "./config";
import type { PoolPolicy } from "./policy";
import { TIP } from "./styles";

const KIND_ICON = { config: null, tuning: Gauge, label: Tag } as const;
const KIND_NAME = { config: "Config", tuning: "Tuning profile", label: "Node label" } as const;

/** One value of the configuration: shortened to fit, whole in its tooltip, with the flavor that locks it. */
function Chip({ chip, flavor }: { chip: ConfigChip; flavor: string | null }) {
  const Icon = KIND_ICON[chip.kind];
  const locked = chip.locked && flavor !== null;
  return (
    <Tooltip>
      <TooltipTrigger
        render={<li />}
        className="inline-flex max-w-44 min-w-0 items-center gap-1 rounded-md border border-border/70 bg-muted/40 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground"
        data-locked={locked ? "" : undefined}
      >
        {locked && <Lock className="size-3 shrink-0" aria-hidden />}
        {Icon && <Icon className="size-3 shrink-0 opacity-70" aria-hidden />}
        <span className="truncate">{chip.text}</span>
        {locked && <span className="sr-only">, set by flavor {flavor}</span>}
      </TooltipTrigger>
      <TooltipContent className={TIP}>
        <span className="block opacity-80">{KIND_NAME[chip.kind]}</span>
        <span className="block font-mono break-all">{chip.text}</span>
        {locked && <span className="block opacity-80">Set by flavor {flavor}</span>}
      </TooltipContent>
    </Tooltip>
  );
}

const DEFAULT = "platform-default";
const MIXED = "mixed";

/** The logical nodepool's one scale-down policy: written on each of its NodePools; "Mixed" while they differ. */
function PolicyPicker({ policy, onChange, locked, flavor, label, testId }: {
  policy: Exclude<PoolPolicy, null>;
  onChange: (policy: string | null) => void;
  locked: boolean;
  flavor: string | null;
  label: string;
  testId: string;
}) {
  const own = policy === MIXED ? null : policy.policy;
  const unknown = own !== null && !POLICIES.some((p) => p.value === own);
  const items = [
    { value: DEFAULT, label: "Platform default", note: "CAPI picks at random." },
    ...POLICIES.map((p) => ({ value: p.value as string, label: p.value as string, note: p.note as string })),
    ...(unknown ? [{ value: own, label: own, note: "Not a policy update-nodepool knows." }] : []),
  ];
  const value = policy === MIXED ? MIXED : (own ?? DEFAULT);
  return (
    <div className="flex items-center gap-1.5" data-testid={testId}>
      <span className="text-[11px] text-muted-foreground">Scale-down</span>
      {locked && <Lock className="size-3 text-muted-foreground" role="img" aria-label={`Set by flavor ${flavor}`} />}
      <Select
        value={value}
        onValueChange={(next) => next && next !== MIXED && onChange(next === DEFAULT ? null : next)}
        items={[...items, { value: MIXED, label: "Mixed" }]}
        disabled={locked}
      >
        <SelectTrigger size="sm" className="w-40 max-w-full text-xs" aria-label={label} data-testid={`${testId}-trigger`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false} className="w-80 max-w-[calc(100vw-2rem)]">
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              <span className="flex min-w-0 flex-col py-0.5">
                <span className={item.value === DEFAULT ? undefined : "font-mono"}>{item.label}</span>
                <span className="text-xs whitespace-normal text-muted-foreground">{item.note}</span>
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/**
 * A logical nodepool's one configuration in one line (ADR-0075 point 4): its
 * configs, tuning profiles and node labels as muted chips, a lock on what the
 * flavor locks, and its scale-down policy, one for every NodePool of it
 * (`aside` in its place where the policy is not picked: the Nodepools tab's).
 */
export function ConfigLine({ chips, policy, onPolicy, policyLocked, flavor, name, testId, aside }: {
  chips: ConfigChip[];
  policy: PoolPolicy;
  onPolicy: (policy: string | null) => void;
  policyLocked: boolean;
  flavor: string | null;
  /** The logical nodepool, in a customer's words. */
  name: string;
  testId: string;
  aside?: React.ReactNode;
}) {
  if (chips.length === 0 && policy === null && !aside) return null;
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 px-3 pb-2", chips.length === 0 && "justify-end")} data-testid={`${testId}-config`}>
      {chips.length > 0 && (
        <ul className="flex min-w-0 basis-full flex-wrap items-center gap-1 sm:basis-0 sm:flex-1" aria-label={`Nodepool ${name} configuration`}>
          {chips.map((chip) => (
            <Chip key={`${chip.kind}:${chip.text}`} chip={chip} flavor={flavor} />
          ))}
        </ul>
      )}
      {policy !== null && (
        <PolicyPicker
          policy={policy}
          onChange={onPolicy}
          locked={policyLocked}
          flavor={flavor}
          label={`Nodepool ${name} scale-down policy`}
          testId={`${testId}-policy`}
        />
      )}
      {policy === null && aside}
    </div>
  );
}
