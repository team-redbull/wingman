"use client";

import { useId, useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import { Hint } from "@/components/common/hint";
import { ValueInput } from "@/components/common/value-input";
import { Segmented } from "@/components/specs/flavor-editor/controls";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { Skeleton } from "@/components/ui/skeleton";
import { canAdd, lift, offeredKeys, shortValue, worthALook, type ValuesDraft } from "@/lib/mce-values";
import { leaves, parseValuesYaml, pathLabel, setAt, toYaml, unsetAt, type ValuePath, type Values } from "@/lib/values";
import type { MceValues } from "@/types";
import { Label, Problem } from "./create-mce-fields";

type View = "form" | "yaml";
const VIEWS = [{ value: "form", label: "Form" }, { value: "yaml", label: "YAML" }] as const;

/** "Start from" nothing: the site's and the platform's values apply alone. */
const NOTHING: ComboboxOption = { value: "empty", label: "Empty" };

/** What a key means where its name misleads beside this dialog's other words. */
const MEANING: Record<string, string> = { mastertag: "The OpenShift release new clusters on it start at, not the MCE's own." };

/** The MCEs a new one can start from: the site's own first, then the others by site. */
function sourceOptions(files: readonly MceValues[], site: string): ComboboxOption[] {
  const ordered = [...files].sort((a, b) => Number(b.site === site) - Number(a.site === site) || a.site.localeCompare(b.site, undefined, { numeric: true }));
  return [NOTHING, ...ordered.map((file) => ({
    value: file.mce, label: file.mce, group: file.site, disabled: file.problem !== null, description: file.problem ?? undefined,
  }))];
}

/** One value: its key, its field, a mark when it deserves a look, and its way out. */
function ValueRow({ path, value, look, onCommit, onRemove }: {
  path: ValuePath;
  value: unknown;
  look: string | null;
  /** Absent: read-only. */
  onCommit?: (next: unknown) => void;
  onRemove: () => void;
}) {
  const label = pathLabel(path);
  const meaning = MEANING[label];
  return (
    <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_3.25rem] items-center gap-2 py-1 pr-1.5 pl-3 text-xs" data-testid={`create-mce-value-${label}`}>
      <span className="min-w-0 font-mono break-all text-muted-foreground">
        {meaning
          ? <Hint hint={meaning} className="justify-start underline decoration-dotted decoration-muted-foreground/50 underline-offset-4">{label}</Hint>
          : label}
      </span>
      {typeof value === "boolean" ? (
        <ValueInput value={value} label={label} onCommit={onCommit} />
      ) : (
        <div className="rounded-lg border border-input bg-background px-1.5 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30">
          <ValueInput value={value} label={label} onCommit={onCommit} />
        </div>
      )}
      <span className="flex items-center justify-end">
        {look && (
          <Hint hint={look} label={`Check ${label}`} testId="create-mce-value-look">
            <span aria-hidden className="size-1.5 rounded-full bg-status-warning" />
          </Hint>
        )}
        {onCommit && (
          <button
            type="button" onClick={onRemove} aria-label={`Remove ${label}`}
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            <X aria-hidden className="size-3.5" />
          </button>
        )}
      </span>
    </div>
  );
}

/** A key's own name typed in the search: `a.b` is `b` under `a`. */
const typedPath = (query: string): string[] => query.split(".").map((key) => key.trim());

/** Add a value: a key other MCEs set, with what it is there, or one typed. */
function AddValue({ files, site, name, values, onAdd }: {
  files: readonly MceValues[];
  site: string;
  name: string;
  values: Values;
  onAdd: (path: ValuePath, value: unknown) => void;
}) {
  const keys = useMemo(() => offeredKeys(files, site, name, values), [files, site, name, values]);
  const options = keys.map(({ path, value, here }) => ({
    value: JSON.stringify(path), label: pathLabel(path), description: shortValue(value), group: here ? `Set at ${site}` : "Set at other sites",
  }));
  return (
    <Combobox
      options={options}
      value={null}
      onValueChange={(chosen) => {
        if (chosen === null) return;
        const path = JSON.parse(chosen) as string[];
        onAdd(path, keys.find((key) => JSON.stringify(key.path) === chosen)?.value ?? "");
      }}
      typed={(query) => {
        const path = typedPath(query);
        if (!canAdd(values, path) || options.some((option) => option.label === query)) return null;
        return { value: JSON.stringify(path), label: query, description: "A key of your own" };
      }}
      placeholder="Add value"
      searchPlaceholder="Search or type a key…"
      emptyMessage="No other key: type one."
      leading={<Plus aria-hidden className="size-3.5" />}
      size="sm"
      className="w-fit text-xs"
      contentClassName="w-80"
      aria-label="Add value"
      data-testid="create-mce-value-add"
    />
  );
}

/** The values as fields, each edit written back as the whole file. */
function ValuesForm({ files, site, name, values, onValues, disabled }: {
  files: readonly MceValues[];
  site: string;
  name: string;
  values: Values;
  onValues: (next: Values) => void;
  disabled: boolean;
}) {
  const rows = leaves(values);
  return (
    <>
      {rows.length > 0 ? (
        <div className="max-h-72 divide-y overflow-y-auto rounded-xl border" data-testid="create-mce-value-rows">
          {rows.map(({ path, value }) => (
            <ValueRow
              key={JSON.stringify(path)} path={path} value={value} look={worthALook(files, site, name, path, value)}
              onCommit={disabled ? undefined : (next) => onValues(setAt(values, path, next))} onRemove={() => onValues(unsetAt(values, path))}
            />
          ))}
        </div>
      ) : (
        <p className="rounded-xl border border-dashed px-3 py-4 text-center text-xs text-muted-foreground" data-testid="create-mce-values-empty">
          Only {site}&apos;s and the platform&apos;s values apply.
        </p>
      )}
      {!disabled && <AddValue files={files} site={site} name={name} values={values} onAdd={(path, value) => onValues(setAt(values, path, value))} />}
    </>
  );
}

/**
 * The new MCE's `values.yaml` (ADR-0082): it starts as another MCE's of the
 * site, under the new name, and is edited as fields or as the file itself.
 * An amber dot marks a value the site's other MCEs do not share. Editing
 * keeps the MCE it started from; choosing another starts again.
 */
export function CreateMceValues({ files, source, text, problem, reading, readError, site, name, onChange, disabled }: {
  files: readonly MceValues[];
  source: string | null;
  /** The file as it would be sent. */
  text: string;
  problem: string | null;
  reading: boolean;
  /** Why the other MCEs' values are unknown; the file can still be written by hand. */
  readError: Error | null;
  site: string;
  name: string;
  onChange: (next: ValuesDraft) => void;
  disabled: boolean;
}) {
  const id = useId();
  const [view, setView] = useState<View>("form");
  const parsed = useMemo(() => parseValuesYaml(text), [text]);
  // What does not parse has no fields: the file stays open until it does
  const shown = parsed.ok ? view : "yaml";
  const edit = (next: string) => onChange({ from: source, text: lift(next, name) });

  if (reading) return <Skeleton className="h-40 w-full rounded-xl" data-testid="create-mce-values-reading" />;
  return (
    <div className="grid min-w-0 gap-2" data-testid="create-mce-values">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Label hint="The new MCE's values.yaml in the day1 repo, over its site's values and the platform's.">Values</Label>
        <div className="order-last flex min-w-0 basis-full items-center gap-2 text-xs text-muted-foreground sm:order-none sm:flex-1 sm:basis-0">
          <span id={`${id}-from`} className="shrink-0">Start from</span>
          <Combobox
            options={sourceOptions(files, site)}
            value={source ?? NOTHING.value}
            onValueChange={(next) => onChange({ from: next === null || next === NOTHING.value ? null : next })}
            searchPlaceholder="Search MCEs…" emptyMessage="No MCE matches." disabled={disabled} size="sm" className="max-w-64 text-xs text-foreground"
            aria-labelledby={`${id}-from`} data-testid="create-mce-values-from"
          />
        </div>
        <Segmented options={VIEWS} value={shown} onChange={setView} label="Values as" size="xs" className="ml-auto" testId="create-mce-values-view" />
      </div>
      {readError && (
        <p className="text-xs text-status-warning-fg" data-testid="create-mce-values-unread">Not filled in: the other MCEs&apos; values could not be read. {readError.message}</p>
      )}
      {shown === "form" && parsed.ok ? (
        <ValuesForm files={files} site={site} name={name} values={parsed.values} onValues={(next) => edit(toYaml(next))} disabled={disabled} />
      ) : (
        <textarea
          value={text} onChange={(e) => edit(e.target.value)} disabled={disabled} rows={Math.min(18, Math.max(6, text.split("\n").length))} spellCheck={false}
          aria-label="values.yaml" aria-invalid={problem !== null} aria-describedby={problem ? `${id}-problem` : undefined} data-testid="create-mce-values-yaml"
          className="w-full resize-y rounded-lg border border-input bg-background px-3 py-2 font-mono text-xs leading-relaxed outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-status-error dark:bg-input/30"
        />
      )}
      {problem && <Problem id={`${id}-problem`}>{problem}</Problem>}
    </div>
  );
}
