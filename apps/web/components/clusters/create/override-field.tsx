"use client";

import { useState } from "react";
import { Code, FileText, List, Plus, Trash2 } from "lucide-react";
import jsYaml from "js-yaml";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { OverrideableField } from "@/types";
import { inputCls } from "./model";

// ── Array item editor ──────────────────────────────────────────────────────────

function ArrayItemEditor({
  item,
  index,
  onUpdate,
  onRemove,
}: {
  item: unknown;
  index: number;
  onUpdate: (v: unknown) => void;
  onRemove: () => void;
}) {
  const isObject = item !== null && typeof item === "object" && !Array.isArray(item);

  if (isObject) {
    const obj = item as Record<string, unknown>;
    return (
      <div className="rounded-lg border bg-muted/20 p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-muted-foreground">Item {index + 1}</span>
          <button type="button" onClick={onRemove} aria-label={`Remove item ${index + 1}`} className="text-muted-foreground hover:text-destructive transition-colors">
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
        {Object.entries(obj).map(([key, val]) => (
          <div key={key} className="flex items-center gap-3">
            <label className="text-xs font-medium text-muted-foreground w-32 shrink-0 truncate">{key}</label>
            <input
              type={typeof val === "number" ? "number" : "text"}
              className="flex-1 min-w-0 rounded border bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-primary/50"
              value={String(val ?? "")}
              onChange={(e) =>
                onUpdate({ ...obj, [key]: typeof val === "number" ? Number(e.target.value) : e.target.value })
              }
            />
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <input
        type="text"
        className="flex-1 min-w-0 rounded border bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-primary/50"
        value={String(item ?? "")}
        onChange={(e) => onUpdate(e.target.value)}
      />
      <button type="button" onClick={onRemove} aria-label={`Remove item ${index + 1}`} className="text-muted-foreground hover:text-destructive transition-colors">
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

// ── Override field ─────────────────────────────────────────────────────────────

function ModeToggle({ mode, onChange, formIcon: FormIcon }: {
  mode: "form" | "yaml"; onChange: (m: "form" | "yaml") => void; formIcon: typeof List;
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

export function OverrideField({
  id,
  field,
  value,
  onChange,
}: {
  id: string;
  field: OverrideableField;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const [mode, setMode] = useState<"form" | "yaml">("form");

  const isArrayValue = Array.isArray(value);
  const isObjectValue = value !== null && typeof value === "object" && !isArrayValue;
  const effectiveType = isArrayValue ? "array" : isObjectValue ? "object" : field.type;

  if (effectiveType === "boolean") {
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
  }

  if (effectiveType === "integer") {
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
  }

  if (effectiveType === "array") {
    const arrValue = Array.isArray(value) ? value : [];
    const yamlStr = typeof value === "string" ? value : jsYaml.dump(arrValue, { indent: 2, lineWidth: 120 });

    const getEmptyItem = () => {
      if (arrValue.length > 0 && typeof arrValue[0] === "object" && arrValue[0] !== null) {
        const template: Record<string, unknown> = {};
        for (const key of Object.keys(arrValue[0] as Record<string, unknown>)) {
          const sample = (arrValue[0] as Record<string, unknown>)[key];
          if (typeof sample === "string") template[key] = "";
          else if (typeof sample === "number") template[key] = 0;
          else if (typeof sample === "boolean") template[key] = false;
          else if (Array.isArray(sample)) template[key] = [];
          else template[key] = "";
        }
        return template;
      }
      return "";
    };

    return (
      <div className="space-y-3" data-testid={id}>
        <ModeToggle mode={mode} onChange={setMode} formIcon={List} />
        {mode === "form" ? (
          <div className="space-y-2">
            {arrValue.length === 0 ? (
              <div className="rounded-lg border-2 border-dashed p-4 text-center text-sm text-muted-foreground">
                No items yet
              </div>
            ) : (
              arrValue.map((item, idx) => (
                <ArrayItemEditor
                  key={idx}
                  item={item}
                  index={idx}
                  onUpdate={(newVal) => {
                    const newArr = [...arrValue];
                    newArr[idx] = newVal;
                    onChange(newArr);
                  }}
                  onRemove={() => onChange(arrValue.filter((_, i) => i !== idx))}
                />
              ))
            )}
            <button
              type="button"
              onClick={() => onChange([...arrValue, getEmptyItem()])}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }), "w-full")}
            >
              <Plus className="h-4 w-4 mr-1" />
              Add Item
            </button>
          </div>
        ) : (
          <textarea
            className="w-full rounded-lg border font-mono text-xs p-3 min-h-[150px] resize-y bg-zinc-950 text-zinc-200 focus:outline-none focus:ring-2 focus:ring-primary/50"
            value={yamlStr}
            placeholder="# Enter array as YAML..."
            onChange={(e) => {
              try {
                const parsed = jsYaml.load(e.target.value);
                onChange(Array.isArray(parsed) ? parsed : e.target.value);
              } catch {
                onChange(e.target.value);
              }
            }}
          />
        )}
      </div>
    );
  }

  if (effectiveType === "object") {
    const objValue = (isObjectValue ? value : {}) as Record<string, unknown>;
    const yamlStr = typeof value === "string" ? value : jsYaml.dump(objValue, { indent: 2, lineWidth: 120 });

    return (
      <div className="space-y-3" data-testid={id}>
        <ModeToggle mode={mode} onChange={setMode} formIcon={FileText} />
        {mode === "form" ? (
          <div className="rounded-lg border bg-muted/20 p-3 space-y-2">
            {Object.keys(objValue).length === 0 ? (
              <div className="text-center text-sm text-muted-foreground py-2">No properties</div>
            ) : (
              Object.entries(objValue).map(([key, val]) => (
                <div key={key} className="flex items-center gap-3">
                  <label className="text-xs font-medium text-muted-foreground w-32 shrink-0 truncate">{key}</label>
                  {typeof val === "boolean" ? (
                    <input
                      type="checkbox"
                      checked={val}
                      onChange={(e) => onChange({ ...objValue, [key]: e.target.checked })}
                      className="h-4 w-4 rounded border-border text-primary"
                    />
                  ) : Array.isArray(val) ? (
                    <input
                      type="text"
                      className="flex-1 min-w-0 rounded border bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-primary/50"
                      value={val.join(", ")}
                      onChange={(e) => onChange({ ...objValue, [key]: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })}
                      placeholder="comma-separated"
                    />
                  ) : typeof val === "object" && val !== null ? (
                    <span className="text-xs text-muted-foreground italic">nested object (use YAML)</span>
                  ) : (
                    <input
                      type={typeof val === "number" ? "number" : "text"}
                      className="flex-1 min-w-0 rounded border bg-background px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-primary/50"
                      value={String(val ?? "")}
                      onChange={(e) => onChange({ ...objValue, [key]: typeof val === "number" ? Number(e.target.value) : e.target.value })}
                    />
                  )}
                </div>
              ))
            )}
          </div>
        ) : (
          <textarea
            className="w-full rounded-lg border font-mono text-xs p-3 min-h-[150px] resize-y bg-zinc-950 text-zinc-200 focus:outline-none focus:ring-2 focus:ring-primary/50"
            value={yamlStr}
            placeholder="# Enter object as YAML..."
            onChange={(e) => {
              try {
                const parsed = jsYaml.load(e.target.value);
                onChange(parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : e.target.value);
              } catch {
                onChange(e.target.value);
              }
            }}
          />
        )}
      </div>
    );
  }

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
