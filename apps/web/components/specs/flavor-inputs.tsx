import { AlertTriangle, History, Lock, SlidersHorizontal } from "lucide-react";
import { ConfigEntryList } from "@/components/specs/config-entries";
import { MirrorEntryList } from "@/components/image-mirrors/mirror-entries";
import { DROP_MCE_MIRRORS, IMAGE_MIRRORS, asMirrorEntries, dropsMceMirrors, mirrorValueText } from "@/lib/image-mirrors";
import { formatPreset, structureSummary } from "@/lib/specs";
import { TUNING, TUNING_RULE, showTuning, tuningNames } from "@/lib/tuning-profiles";
import { isMapping } from "@/lib/values";
import { cn } from "@/lib/utils";
import type { SpecEntry } from "@/types";

/**
 * A warning panel: rules a stored flavor breaks (`warnings` of a spec), or
 * what an import preview says about the flavor. Amber, above what it is about.
 */
export function WarningPanel({
  title,
  description,
  lines,
  className,
  ...props
}: {
  title: string;
  description?: React.ReactNode;
  lines: string[];
  className?: string;
  "data-testid"?: string;
}) {
  if (lines.length === 0) return null;
  return (
    <section
      className={cn("rounded-xl border border-status-warning/40 bg-status-warning/5 p-4 text-sm", className)}
      {...props}
    >
      <div className="flex items-start gap-2.5">
        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-status-warning" aria-hidden />
        <div className="min-w-0 space-y-1.5">
          <h2 className="font-semibold text-status-warning-fg">{title}</h2>
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
          <ul className="list-disc pl-4 space-y-0.5 text-status-warning-fg">
            {lines.map((line, i) => (
              <li key={i} className="break-words">{line}</li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

/** One value of `spec.day1.values`, at its template-input path (`owner_anaf`, `nodepools[0].configs`). */
interface InputRow {
  path: string;
  field: string;
  value: unknown;
}

/** The top-level inputs, then one group per item of a list of mappings (each nodepool). */
interface InputGroup {
  key: string;
  title: string | null;
  rows: InputRow[];
}

function itemTitle(list: string, index: number): string {
  return list === "nodepools" ? `Nodepool ${index + 1}` : `${list.replace(/_/g, " ")} ${index + 1}`;
}

function inputGroups(values: Record<string, unknown>): InputGroup[] {
  const top: InputRow[] = [];
  const items: InputGroup[] = [];
  for (const [key, value] of Object.entries(values)) {
    // The image mirrors are one value (locked or preset as a whole), shown in one row
    if (Array.isArray(value) && value.length > 0 && value.every(isMapping) && key !== IMAGE_MIRRORS) {
      value.forEach((item, i) => {
        items.push({
          key: `${key}[${i}]`,
          title: itemTitle(key, i),
          rows: Object.entries(item).map(([field, v]) => ({ path: `${key}[${i}].${field}`, field, value: v })),
        });
      });
    } else {
      top.push({ path: key, field: key, value });
    }
  }
  return [...(top.length > 0 ? [{ key: "", title: null, rows: top }] : []), ...items];
}

const isRule = (lock: string) => lock.includes("[*]");

/** `nodepools[*].configs` → matches `nodepools[3].configs`; a lock also covers what is under it. */
function lockPattern(lock: string): RegExp {
  const escaped = lock.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\[\\\*\\\]/g, "\\[\\d+\\]");
  return new RegExp(`^${escaped}(?=$|[.[])`);
}

/** The lock that fixes the value at `path`, the rule first (a rule beside a position enforces the rule). */
function lockOf(path: string, locks: readonly string[]): string | null {
  const ordered = [...locks].sort((a, b) => Number(isRule(b)) - Number(isRule(a)));
  return ordered.find((lock) => lockPattern(lock).test(path)) ?? null;
}

function InputValue({ field, value }: { field: string; value: unknown }) {
  if (field === "configs" && Array.isArray(value)) return <ConfigEntryList value={value} />;
  if (field === TUNING) return <span className="text-xs font-mono text-foreground/80 break-all">{showTuning(tuningNames(value))}</span>;
  if (field === IMAGE_MIRRORS) return <MirrorEntryList entries={asMirrorEntries(value)} testId="flavor-mirror-list" />;
  if (field === DROP_MCE_MIRRORS) {
    return <span className="text-xs text-foreground/80">{mirrorValueText(DROP_MCE_MIRRORS, value)}</span>;
  }
  if (isMapping(value)) {
    const pairs = Object.entries(value);
    if (pairs.length === 0) return <span className="text-xs text-muted-foreground">None</span>;
    return (
      <span className="flex flex-wrap justify-end gap-1">
        {pairs.map(([k, v]) => (
          <span key={k} className="rounded-md border bg-muted/40 px-1.5 py-0.5 font-mono text-xs break-all">
            {k}={formatPreset(v)}
          </span>
        ))}
      </span>
    );
  }
  if (value === "") return <span className="text-xs text-muted-foreground">Empty</span>;
  return <span className="text-xs font-mono text-foreground/80 break-all">{formatPreset(value)}</span>;
}

/**
 * What a value is at create: a preset; locked by a lock day1 enforces; or
 * locked in the file by a lock that breaks a rule, which day1 does not
 * enforce (the flavor's warnings say why), so a create treats it as a preset.
 * A nodepool's replicas, from before 3.75.0, are only each zone's starting
 * number, locked or not: a flavor no longer sets them (ADR-0040's 2026-12-03
 * amendment).
 */
type ValueKind =
  | { kind: "preset" }
  | { kind: "starting" }
  | { kind: "locked"; lock: string }
  | { kind: "unenforced"; lock: string };

const REPLICAS = /^nodepools\[\d+\]\.replicas$/;

function kindOf(path: string, locks: readonly string[], enforced: readonly string[]): ValueKind {
  if (REPLICAS.test(path)) return { kind: "starting" };
  const lock = lockOf(path, enforced);
  if (lock) return { kind: "locked", lock };
  const inFile = lockOf(path, locks);
  return inFile ? { kind: "unenforced", lock: inFile } : { kind: "preset" };
}

function ValueKindBadge({ value }: { value: ValueKind }) {
  const chip = "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium";
  if (value.kind === "preset") {
    return (
      <span className={cn(chip, "border text-muted-foreground")}>
        <SlidersHorizontal className="h-3 w-3" aria-hidden />Preset
      </span>
    );
  }
  if (value.kind === "starting") {
    return (
      <span
        title="A flavor no longer sets replicas: a create starts each zone at this number, and the editor drops it on the next save"
        className={cn(chip, "border border-dashed text-muted-foreground")}
      >
        <History className="h-3 w-3" aria-hidden />A starting number from before 3.75.0
      </span>
    );
  }
  if (value.kind === "unenforced") {
    return (
      <span
        title={`${value.lock} is in the file's locked_paths, but it breaks a rule (see the warnings), so a create does not enforce it`}
        className={cn(chip, "bg-status-warning/10 text-status-warning-fg")}
      >
        <AlertTriangle className="h-3 w-3" aria-hidden />Locked in the file · not enforced
      </span>
    );
  }
  return (
    <span title={`Locked by ${value.lock}`} className={cn(chip, "bg-primary/10 text-primary")}>
      <Lock className="h-3 w-3" aria-hidden />Locked{isRule(value.lock) && <> · every nodepool</>}
    </span>
  );
}

/** In a narrow card, lists and maps go under their name and scalars beside it, at the right. */
const isWide = (value: unknown) => Array.isArray(value) || (isMapping(value) && Object.keys(value).length > 0);

/**
 * In a wide card (the overview gives it the page's width) every value starts
 * in one column beside its name, so a long flavor reads down two columns
 * instead of across the page.
 */
function InputRowView({ row, kind }: { row: InputRow; kind: ValueKind }) {
  const wide = isWide(row.value);
  return (
    <div
      data-testid={`flavor-input-${row.path}`}
      data-kind={kind.kind}
      className={cn(
        "px-3 py-2 @xl:grid @xl:grid-cols-[18rem_minmax(0,1fr)] @xl:items-baseline @xl:gap-x-4",
        wide ? "space-y-1.5 @xl:space-y-0" : "flex items-center justify-between gap-3"
      )}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-sm font-mono break-all">{row.field}</span>
        <ValueKindBadge value={kind} />
      </div>
      <div className={cn("min-w-0 @xl:text-left @xl:[&>span]:justify-start", wide ? "[&>span]:justify-start" : "text-right")}>
        <InputValue field={row.field} value={row.value} />
      </div>
    </div>
  );
}

/**
 * What a cluster of this flavor starts from (ADR-0026): every value in
 * `spec.day1.values` is a preset, prefilled at create and overridable, unless
 * a lock day1 enforces (`enforced_locks`) fixes it. A locked value can't be
 * changed at create, and a later edit of the cluster file shows as drift
 * (ADR-0036). A lock in `locked_paths` that breaks a rule is not enforced
 * and is shown as such; the flavor's warnings say why.
 */
export function FlavorInputsCard({ spec }: { spec: SpecEntry }) {
  const { values = {}, structure, locked_paths: locks = [], variables } = spec.spec.day1;
  // An older day1 does not send enforced_locks: every lock in the file is enforced there
  const enforced = spec.enforced_locks ?? locks;
  const groups = inputGroups(values);
  const rows = groups.flatMap((g) => g.rows);
  const kinds = new Map(rows.map((r) => [r.path, kindOf(r.path, locks, enforced)]));
  const count = (kind: ValueKind["kind"]) => rows.filter((r) => kinds.get(r.path)?.kind === kind).length;
  const presetCount = count("preset");
  const lockedCount = count("locked");
  const unenforcedCount = count("unenforced");
  const startingCount = count("starting");
  // A lock with no value fixes nothing (the flavor's warnings say so too); one on replicas is no lock at all
  const withoutValue = locks.filter((lock) => !REPLICAS.test(lock) && !rows.some((r) => lockPattern(lock).test(r.path)));
  const shape = structureSummary(structure);

  return (
    <div className="@container bg-card rounded-xl border shadow-sm p-5 space-y-4" data-testid="flavor-inputs">
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <h2 className="text-sm font-semibold">Cluster inputs</h2>
        <p className="text-xs text-muted-foreground" data-testid="flavor-input-counts">
          {presetCount} preset{presetCount !== 1 ? "s" : ""} · {lockedCount} locked
          {unenforcedCount > 0 && <> · {unenforcedCount} not enforced</>}
          {startingCount > 0 && <> · {startingCount} from before 3.75.0</>}
        </p>
      </div>

      <dl className="grid max-w-2xl gap-1.5 text-xs text-muted-foreground">
        <div className="flex gap-2">
          <dt className="w-20 shrink-0 font-medium text-foreground">Preset</dt>
          <dd>Prefilled when a cluster is created; the person creating it can change it.</dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-20 shrink-0 font-medium text-primary">Locked</dt>
          <dd>Fixed by the flavor: a create can&apos;t change it, and a later edit of the cluster file shows as drift.</dd>
        </div>
        {startingCount > 0 && (
          <div className="flex gap-2" data-testid="flavor-starting-note">
            <dt className="w-20 shrink-0 font-medium text-foreground">Replicas</dt>
            <dd>
              From before 3.75.0: a flavor no longer sets them. A create starts each zone at this number, never locked and
              never drift; the editor drops it on the next save.
            </dd>
          </div>
        )}
        {unenforcedCount > 0 && (
          <div className="flex gap-2" data-testid="flavor-unenforced-note">
            <dt className="w-20 shrink-0 font-medium text-status-warning-fg">Not enforced</dt>
            <dd>
              Locked in the flavor&apos;s file, but the lock breaks a rule (see the warnings above), so a create treats
              the value as a preset and nothing drifts from it.
            </dd>
          </div>
        )}
      </dl>

      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No values — every template input is filled in when a cluster is created.
        </p>
      ) : (
        <div className="space-y-3">
          {groups.map((group) => (
            <div key={group.key} className="space-y-1.5">
              {group.title && (
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                  {group.title}
                  <span className="ml-1.5 normal-case tracking-normal font-mono">{group.key}</span>
                </p>
              )}
              <div className="rounded-lg border divide-y divide-border/50">
                {group.rows.map((row) => (
                  <InputRowView key={row.path} row={row} kind={kinds.get(row.path) ?? { kind: "preset" }} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {enforced.some((lock) => isRule(lock) && lock !== TUNING_RULE) && (
        <p className="max-w-2xl text-xs text-muted-foreground" data-testid="flavor-configs-rule">
          <span className="font-mono">nodepools[*].configs</span> is a rule: every nodepool of a cluster has exactly
          these configs, in any order, and <span className="font-mono">nm-conf</span> is each nodepool&apos;s own network
          config for its own hardware. The hardware shown is only the create form&apos;s preset.
        </p>
      )}
      {enforced.includes(TUNING_RULE) && (
        <p className="max-w-2xl text-xs text-muted-foreground" data-testid="flavor-tuning-rule">
          <span className="font-mono">{TUNING_RULE}</span> is a rule: every nodepool of a cluster has exactly these tuning
          profiles, in any order. Changing them can reboot a nodepool&apos;s nodes.
        </p>
      )}
      {(IMAGE_MIRRORS in values || DROP_MCE_MIRRORS in values) && (
        <p className="max-w-2xl text-xs text-muted-foreground" data-testid="flavor-mirrors-note">
          <span className="font-mono">{IMAGE_MIRRORS}</span> are the cluster&apos;s own image mirrors, written to its
          file&apos;s <span className="font-mono">imageContentSources</span>. The chart merges them with the MCE&apos;s
          default mirrors
          {dropsMceMirrors(values[DROP_MCE_MIRRORS]) ? (
            <>
              , but <span className="font-mono">{DROP_MCE_MIRRORS}</span> drops those: the cluster uses only its own.
            </>
          ) : (
            <>
              {" "}unless <span className="font-mono">{DROP_MCE_MIRRORS}</span> drops them.
            </>
          )}
        </p>
      )}

      {withoutValue.length > 0 && (
        <div className="space-y-1.5" data-testid="flavor-locks-without-value">
          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Locked without a value</p>
          <p className="text-xs text-muted-foreground">These locks fix nothing, so they are not enforced.</p>
          <div className="flex flex-wrap gap-1.5">
            {withoutValue.map((lock) => (
              <span key={lock} className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-mono break-all text-muted-foreground">
                <Lock className="h-3 w-3 shrink-0" aria-hidden />{lock}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Structure</p>
        <p className="text-sm">
          {shape.length > 0 ? shape.join(", ") : <span className="text-xs text-muted-foreground">No list counts fixed by this flavor.</span>}
        </p>
      </div>

      {variables.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Declared variables (legacy)</p>
          <div className="max-w-2xl space-y-1">
            {variables.map((v) => (
              <div key={v.name} className="flex items-center justify-between py-1.5 border-b border-border/50 last:border-0">
                <div>
                  <span className="text-sm font-mono">{v.name}</span>
                  {v.required && <span className="ml-1 text-xs text-destructive">*</span>}
                </div>
                <span className="text-xs text-muted-foreground">{v.type}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
