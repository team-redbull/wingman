"use client";

import { getValueAtPath } from "@/components/specs/configure-overrideable-dialog";
import { cn } from "@/lib/utils";
import type { OverrideableField, SpecAddon } from "@/types";
import { OverrideField } from "./override-field";
import type { AddonOverrides } from "./use-addon-overrides";

/** One add-on of the flavor: its overrideable fields, or its full values as YAML. */
function AddonCard({ addon, state }: { addon: SpecAddon; state: AddonOverrides }) {
  const { addonCatalog, addonOverrides, overrideModes, addonYamlText, toggleYamlMode } = state;
  const addonKey = `${addon.team}/${addon.name}`;
  const catalogEntry = addonCatalog.find((a) => a.team === addon.team && a.name === addon.name);
  const fields = addon.overrideable ?? [];
  const values = addonOverrides[addonKey] ?? {};
  const isYamlMode = overrideModes[addonKey] === "yaml";
  const valueOf = (f: OverrideableField) => getValueAtPath(values, f.path) ?? f.default ?? "";
  const isComplex = (f: OverrideableField) => f.type === "array" || f.type === "object" || Array.isArray(valueOf(f));
  const ordered = [...fields.filter((f) => !isComplex(f)), ...fields.filter(isComplex)];

  return (
    <div className="rounded-xl border bg-background overflow-hidden" data-testid={`addon-${addon.team}-${addon.name}`}>
      <div className="flex items-center justify-between gap-3 px-4 py-3 bg-muted/20 border-b">
        <div className="flex items-center gap-3 min-w-0">
          <div className="h-8 w-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
            <span className="text-xs font-bold text-primary">{addon.name.charAt(0).toUpperCase()}</span>
          </div>
          <div className="min-w-0 flex items-center gap-2">
            <span className="font-semibold text-sm truncate">{addon.name}</span>
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary font-medium shrink-0">
              {addon.version}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-xs text-muted-foreground bg-muted px-2 py-1 rounded">{addon.team}</span>
          {(fields.length > 0 || catalogEntry) && (
            <button
              type="button"
              onClick={() => toggleYamlMode(addonKey, !isYamlMode, catalogEntry?.default_values ?? {})}
              className={cn(
                "text-xs px-2 py-1 rounded border transition-colors",
                isYamlMode
                  ? "bg-primary/10 border-primary/30 text-primary"
                  : "bg-muted border-border text-muted-foreground hover:text-foreground"
              )}
            >
              {isYamlMode ? "Fields" : "Full Values"}
            </button>
          )}
        </div>
      </div>

      {isYamlMode ? (
        <div className="p-4">
          <p className="text-xs text-muted-foreground mb-2">
            Edit the values YAML. Every key here is recorded as an override; remove keys to keep the addon&apos;s defaults.
          </p>
          <textarea
            data-testid={`override-yaml-${addon.team}-${addon.name}`}
            className="w-full rounded-lg border bg-zinc-950 text-zinc-200 px-3 py-2.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-primary/50 resize-y min-h-[200px]"
            value={addonYamlText[addonKey] ?? ""}
            onChange={(e) => state.setYamlText(addonKey, e.target.value)}
            spellCheck={false}
          />
        </div>
      ) : fields.length > 0 ? (
        <div className="p-4 space-y-4">
          {ordered.map((field) => (
            <div key={field.path} className="space-y-1.5">
              <label htmlFor={`override-field-${addon.team}-${addon.name}-${field.path.replace(/\./g, "-")}`} className="text-xs font-medium text-muted-foreground uppercase tracking-wide break-all">
                {field.path}
              </label>
              <OverrideField
                id={`override-field-${addon.team}-${addon.name}-${field.path.replace(/\./g, "-")}`}
                field={field}
                value={valueOf(field)}
                onChange={(val) => state.setField(addonKey, field.path, val)}
              />
              {field.description && (
                <p className="text-xs text-muted-foreground">{field.description}</p>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="px-4 py-3 text-xs text-muted-foreground italic">
          No configurable fields defined in spec.{catalogEntry ? ' Use "Full Values" to set chart values.' : ""}
        </div>
      )}
    </div>
  );
}

/** Addons and overrides: the values of the flavor's day2 add-ons on this cluster. */
export function AddonsSection({ addons, state }: { addons: SpecAddon[]; state: AddonOverrides }) {
  return (
    <div className="bg-card rounded-xl border shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b bg-muted/30">
        <h2 className="text-sm font-semibold">Addon Configuration</h2>
        <p className="text-xs text-muted-foreground mt-0.5">
          Values for the flavor&apos;s day2 add-ons on this cluster. They are recorded in the cluster file and used when the addons are installed.
        </p>
      </div>
      <div className="p-5 space-y-4">
        {addons.map((addon) => <AddonCard key={`${addon.team}/${addon.name}`} addon={addon} state={state} />)}
      </div>
    </div>
  );
}
