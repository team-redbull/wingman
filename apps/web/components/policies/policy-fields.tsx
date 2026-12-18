"use client";

import { useId, type ReactNode } from "react";
import { Info } from "lucide-react";
import { Hint } from "@/components/common/hint";
import { Segmented } from "@/components/specs/flavor-editor/controls";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MEASURES, type PolicyForm, type PolicyKindChoice, type SwapChoice } from "@/lib/policies";
import { cn } from "@/lib/utils";
import type { MachineConfigs } from "@/types";

const inputClass =
  "h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 placeholder:text-muted-foreground/60 disabled:opacity-60 dark:bg-input/30";

const KINDS = [
  { value: "limit", label: "Limit" },
  { value: "replace", label: "Replacement" },
] as const satisfies readonly { value: PolicyKindChoice; label: string }[];

const SWAPS = [
  { value: "machine-config", label: "Machine config" },
  { value: "network-config", label: "Network config" },
] as const satisfies readonly { value: SwapChoice; label: string }[];

/** A label, the control, and a hint mark when the label needs one. */
function Field({ id, label, hint, children, className }: { id?: string; label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("grid min-w-0 content-start gap-1.5", className)}>
      <span className="flex h-4 items-center gap-1 text-xs font-medium text-muted-foreground">
        {id ? <label htmlFor={id}>{label}</label> : <span>{label}</span>}
        {hint && (
          <Hint hint={hint} label={`About ${label}`} className="text-muted-foreground/70">
            <Info className="size-3" aria-hidden />
          </Hint>
        )}
      </span>
      {children}
    </div>
  );
}

function LimitFields({ form, set }: { form: PolicyForm; set: (patch: Partial<PolicyForm>) => void }) {
  const maxId = useId();
  const measure = MEASURES.find((m) => m.value === form.measure) ?? MEASURES[0];
  return (
    <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
      <Field label="Measure" hint={measure.hint}>
        <Segmented
          options={MEASURES.map((m) => ({ value: m.value, label: m.label }))}
          value={form.measure}
          onChange={(value) => set({ measure: value })}
          label="Measure"
          testId="policy-measure"
          className="w-fit"
        />
      </Field>
      <Field id={maxId} label="Maximum">
        <input
          id={maxId}
          inputMode="numeric"
          autoComplete="off"
          value={form.max}
          onChange={(e) => set({ max: e.target.value.replace(/\D/g, "") })}
          placeholder={form.measure === "cluster-nodes" ? "40" : "240"}
          className={cn(inputClass, "tabular-nums")}
          data-testid="policy-max"
        />
      </Field>
    </div>
  );
}

function MachineConfigFields({ form, set, catalog }: { form: PolicyForm; set: (patch: Partial<PolicyForm>) => void; catalog?: MachineConfigs }) {
  const offered: ComboboxOption[] = (catalog?.static_configs ?? []).map((c) => ({ value: c.name, label: c.name, group: c.folder || undefined }));
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Replaces" hint="A config clusters list today. It may already be gone from mc-files/: type its name.">
        <Combobox
          options={offered}
          value={form.from || null}
          onValueChange={(value) => set({ from: value ?? "" })}
          typed={(query) => (query ? { value: query, label: query, description: "Not in mc-files/" } : null)}
          placeholder="workers-chrony-configuration"
          aria-label="Replaces"
          className="w-full font-mono text-xs"
          data-testid="policy-from"
        />
      </Field>
      <Field label="With" hint="A config in mc-files/: new clusters and nodepools get it at once.">
        <Combobox
          options={offered.filter((o) => o.value !== form.from)}
          value={form.to || null}
          onValueChange={(value) => set({ to: value ?? "" })}
          placeholder="worker-ntp-configuration"
          aria-label="With"
          className="w-full font-mono text-xs"
          data-testid="policy-to"
        />
      </Field>
    </div>
  );
}

/** Each hardware type as a toggle: pressed is replaced. */
function HardwareToggles({ chosen, offered, onChange, exclude }: { chosen: string[]; offered: string[]; onChange: (next: string[]) => void; exclude: string }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Hardware types replaced" data-testid="policy-from-hardware">
      {offered.filter((h) => h !== exclude).map((hardware) => {
        const on = chosen.includes(hardware);
        return (
          <button
            key={hardware}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? chosen.filter((h) => h !== hardware) : [...chosen, hardware])}
            className={cn(
              "h-7 rounded-md border px-2.5 font-mono text-xs transition-[background-color,color,border-color,scale] duration-[120ms] ease-out active:scale-[0.97] motion-reduce:transition-none",
              on ? "border-primary/40 bg-primary/10 text-primary" : "text-muted-foreground hover:border-foreground/30 hover:text-foreground"
            )}
          >
            {hardware}
          </button>
        );
      })}
    </div>
  );
}

function NetworkConfigFields({ form, set, catalog }: { form: PolicyForm; set: (patch: Partial<PolicyForm>) => void; catalog?: MachineConfigs }) {
  const hardware = (catalog?.hardware_types ?? []).map((h) => h.name);
  const items = hardware.map((h) => ({ value: h, label: h }));
  return (
    <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
      <Field label="Replaces" hint="The hardware types whose templates the clusters' network configs come from today.">
        <HardwareToggles chosen={form.fromHardware} offered={hardware} exclude={form.toHardware} onChange={(fromHardware) => set({ fromHardware })} />
      </Field>
      <Field label="With" hint="The template every replaced network config is rendered from: generic is plain nm-conf, for any hardware.">
        <Select value={form.toHardware || null} onValueChange={(value) => value && set({ toHardware: value, fromHardware: form.fromHardware.filter((h) => h !== value) })} items={items}>
          <SelectTrigger className="w-full font-mono text-xs" aria-label="With" data-testid="policy-to-hardware">
            <SelectValue placeholder="generic" />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            {items.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </Field>
    </div>
  );
}

function ReplaceFields({ form, set, catalog }: { form: PolicyForm; set: (patch: Partial<PolicyForm>) => void; catalog?: MachineConfigs }) {
  const deadlineId = useId();
  return (
    <div className="grid gap-4">
      <Segmented options={SWAPS} value={form.swap} onChange={(swap) => set({ swap })} label="What it replaces" testId="policy-swap" className="w-fit" />
      {form.swap === "machine-config" ? <MachineConfigFields form={form} set={set} catalog={catalog} /> : <NetworkConfigFields form={form} set={set} catalog={catalog} />}
      <Field id={deadlineId} label="Deadline" hint="Optional. After it, a cluster still on the old one shows it overdue." className="sm:w-48">
        <input id={deadlineId} type="date" value={form.deadline} onChange={(e) => set({ deadline: e.target.value })} className={cn(inputClass, "tabular-nums")} data-testid="policy-deadline" />
      </Field>
    </div>
  );
}

/**
 * A policy's fields (ADR-0076): its kind, name and description, then a
 * limit's measure and maximum, or a replacement's configs or hardware types
 * from `mc-files/` and its deadline. Editing keeps the name: it is the file's.
 */
export function PolicyFields({ form, onChange, catalog, editing }: { form: PolicyForm; onChange: (next: PolicyForm) => void; catalog?: MachineConfigs; editing: boolean }) {
  const nameId = useId();
  const descriptionId = useId();
  const set = (patch: Partial<PolicyForm>) => onChange({ ...form, ...patch });
  return (
    <div className="grid gap-4" data-testid="policy-fields">
      <Segmented options={KINDS} value={form.kind} onChange={(kind) => set({ kind })} label="Kind" testId="policy-kind" className="w-fit" />
      <div className="grid gap-4 sm:grid-cols-[14rem_1fr]">
        <Field id={nameId} label="Name" hint={editing ? "The file's name: it does not change." : "policies/<name>.yaml in the day1 repo."}>
          <input
            id={nameId}
            value={form.name}
            onChange={(e) => set({ name: e.target.value.toLowerCase() })}
            disabled={editing}
            placeholder={form.kind === "limit" ? "max-nodes-per-cluster" : "chrony-to-ntp"}
            autoComplete="off"
            spellCheck={false}
            className={cn(inputClass, "font-mono text-xs")}
            data-testid="policy-name"
          />
        </Field>
        <Field id={descriptionId} label="Description">
          <input
            id={descriptionId}
            value={form.description}
            onChange={(e) => set({ description: e.target.value })}
            placeholder="What it is for"
            maxLength={500}
            className={inputClass}
            data-testid="policy-description"
          />
        </Field>
      </div>
      {form.kind === "limit" ? <LimitFields form={form} set={set} /> : <ReplaceFields form={form} set={set} catalog={catalog} />}
    </div>
  );
}
