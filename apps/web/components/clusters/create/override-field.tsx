"use client";

import { useState, type ReactNode } from "react";
import { Code, FileText, List, Plus, Trash2 } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { OverrideableField } from "@/types";
import { emptyItemLike, inputCls, yamlText, yamlValue, type YamlShape } from "./model";

type Mode = "form" | "yaml";

/** The small input of a key in an item or an object. */
const CELL_INPUT =
  "flex-1 min-w-0 rounded border bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-primary/50";

function ModeToggle({ mode, onChange, formIcon: FormIcon }: {
  mode: Mode; onChange: (m: Mode) => void; formIcon: typeof List;
}) {
  return (
    <div className="flex items-center gap-1 p-0.5 rounded-lg bg-muted/50 w-fit">
      {([["form", FormIcon, "Form"], ["yaml", Code, "YAML"]] as const).map(([value, Icon, label]) => (
        <button
          key={value}
          type="button"
          onClick={() => onChange(value)}
          className={cn(
            "flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-all",
            mode === value ? "bg-background shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"
          )}
        >
          <Icon className="h-3.5 w-3.5" />
          {label}
        </button>
      ))}
    </div>
  );
}

/** The value as YAML; text that parses to the value's shape replaces it, anything else stays text. */
function YamlEditor({ value, fallback, shape, onChange }: {
  value: unknown; fallback: unknown; shape: YamlShape; onChange: (v: unknown) => void;
}) {
  return (
    <textarea
      className="w-full rounded-lg border font-mono text-xs p-3 min-h-[150px] resize-y bg-zinc-950 text-zinc-200 focus:outline-none focus:ring-2 focus:ring-primary/50"
      value={yamlText(value, fallback)}
      placeholder={`# Enter ${shape} as YAML...`}
      onChange={(e) => onChange(yamlValue(e.target.value, shape))}
    />
  );
}

/** One key of an item or an object, its name beside its control. */
function KeyRow({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <label className="text-xs font-medium text-muted-foreground w-32 shrink-0 truncate">{name}</label>
      {children}
    </div>
  );
}

/** A number or a text, kept a number when it was one. */
function ScalarInput({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
  return (
    <input
      type={typeof value === "number" ? "number" : "text"}
      className={CELL_INPUT}
      value={String(value ?? "")}
      onChange={(e) => onChange(typeof value === "number" ? Number(e.target.value) : e.target.value)}
    />
  );
}

function RemoveItem({ index, onRemove }: { index: number; onRemove: () => void }) {
  return (
    <button type="button" onClick={onRemove} aria-label={`Remove item ${index + 1}`} className="text-muted-foreground hover:text-destructive transition-colors">
      <Trash2 className="h-3.5 w-3.5" />
    </button>
  );
}

/** One item of a list: an object's keys, else one text. */
function ArrayItemEditor({ item, index, onUpdate, onRemove }: {
  item: unknown; index: number; onUpdate: (v: unknown) => void; onRemove: () => void;
}) {
  if (item !== null && typeof item === "object" && !Array.isArray(item)) {
    const obj = item as Record<string, unknown>;
    return (
      <div className="rounded-lg border bg-muted/20 p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">Item {index + 1}</span>
          <RemoveItem index={index} onRemove={onRemove} />
        </div>
        {Object.entries(obj).map(([key, val]) => (
          <KeyRow key={key} name={key}>
            <ScalarInput value={val} onChange={(v) => onUpdate({ ...obj, [key]: v })} />
          </KeyRow>
        ))}
      </div>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <input type="text" className={CELL_INPUT} value={String(item ?? "")} onChange={(e) => onUpdate(e.target.value)} />
      <RemoveItem index={index} onRemove={onRemove} />
    </div>
  );
}

interface ComplexProps {
  id: string;
  value: unknown;
  onChange: (v: unknown) => void;
  mode: Mode;
  onMode: (m: Mode) => void;
}

/** A list: its items one by one, or the whole list as YAML. */
function ArrayOverride({ id, value, onChange, mode, onMode }: ComplexProps) {
  const items = Array.isArray(value) ? value : [];
  return (
    <div className="space-y-3" data-testid={id}>
      <ModeToggle mode={mode} onChange={onMode} formIcon={List} />
      {mode === "form" ? (
        <div className="space-y-2">
          {items.length === 0 ? (
            <div className="rounded-lg border-2 border-dashed p-4 text-center text-sm text-muted-foreground">
              No items yet
            </div>
          ) : (
            items.map((item, idx) => (
              <ArrayItemEditor
                key={idx}
                item={item}
                index={idx}
                onUpdate={(v) => onChange(items.map((old, i) => (i === idx ? v : old)))}
                onRemove={() => onChange(items.filter((_, i) => i !== idx))}
              />
            ))
          )}
          <button
            type="button"
            onClick={() => onChange([...items, emptyItemLike(items)])}
            className={cn(buttonVariants({ variant: "outline", size: "sm" }), "w-full")}
          >
            <Plus className="h-4 w-4 mr-1" />
            Add Item
          </button>
        </div>
      ) : (
        <YamlEditor value={value} fallback={items} shape="array" onChange={onChange} />
      )}
    </div>
  );
}

/** A key's control in an object: a checkbox, a comma-separated list, or a number or text; a nested object is YAML's. */
function ObjectKeyInput({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
  if (typeof value === "boolean") {
    return (
      <input
        type="checkbox"
        checked={value}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 rounded border-border text-primary"
      />
    );
  }
  if (Array.isArray(value)) {
    return (
      <input
        type="text"
        className={CELL_INPUT}
        value={value.join(", ")}
        onChange={(e) => onChange(e.target.value.split(",").map((s) => s.trim()).filter(Boolean))}
        placeholder="comma-separated"
      />
    );
  }
  if (typeof value === "object" && value !== null) {
    return <span className="text-xs text-muted-foreground italic">nested object (use YAML)</span>;
  }
  return <ScalarInput value={value} onChange={onChange} />;
}

/** An object: its keys one by one, or the whole object as YAML. */
function ObjectOverride({ id, value, onChange, mode, onMode }: ComplexProps) {
  const obj = (value !== null && typeof value === "object" && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
  return (
    <div className="space-y-3" data-testid={id}>
      <ModeToggle mode={mode} onChange={onMode} formIcon={FileText} />
      {mode === "form" ? (
        <div className="rounded-lg border bg-muted/20 p-3 space-y-2">
          {Object.keys(obj).length === 0 ? (
            <div className="text-center text-sm text-muted-foreground py-2">No properties</div>
          ) : (
            Object.entries(obj).map(([key, val]) => (
              <KeyRow key={key} name={key}>
                <ObjectKeyInput value={val} onChange={(v) => onChange({ ...obj, [key]: v })} />
              </KeyRow>
            ))
          )}
        </div>
      ) : (
        <YamlEditor value={value} fallback={obj} shape="object" onChange={onChange} />
      )}
    </div>
  );
}

/** An add-on's overrideable field, by the type its value has (a list or an object), else the type the flavor declares. */
export function OverrideField({ id, field, value, onChange }: {
  id: string; field: OverrideableField; value: unknown; onChange: (v: unknown) => void;
}) {
  // Kept here, so a list or an object that becomes text while typed YAML keeps its mode
  const [mode, setMode] = useState<Mode>("form");
  const type = Array.isArray(value) ? "array" : value !== null && typeof value === "object" ? "object" : field.type;

  switch (type) {
    case "array":
      return <ArrayOverride id={id} value={value} onChange={onChange} mode={mode} onMode={setMode} />;
    case "object":
      return <ObjectOverride id={id} value={value} onChange={onChange} mode={mode} onMode={setMode} />;
    case "boolean":
      return (
        <div className="flex items-center gap-3 p-3 rounded-lg border bg-muted/20">
          <input
            type="checkbox"
            id={id}
            data-testid={id}
            checked={Boolean(value)}
            onChange={(e) => onChange(e.target.checked)}
            className="h-5 w-5 rounded border-border text-primary cursor-pointer"
          />
          <label htmlFor={id} className="text-sm cursor-pointer select-none">
            {field.description || field.path}
          </label>
        </div>
      );
    case "integer":
      return (
        <input
          type="number"
          id={id}
          data-testid={id}
          className={inputCls}
          value={String(value ?? "")}
          onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))}
        />
      );
    default:
      return (
        <input
          type="text"
          id={id}
          data-testid={id}
          className={inputCls}
          value={String(value ?? "")}
          placeholder={field.description || field.path}
          onChange={(e) => onChange(e.target.value)}
        />
      );
  }
}
