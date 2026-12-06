"use client";

import { fieldInputClassName, type FieldValue } from "@/components/clusters/dynamic-variable-form";
import { cn } from "@/lib/utils";
import type { TemplateField } from "@/types";
import { formatVariableName } from "./form-values";

/** An owner number (ADR-0028): text, typed on a numeric keypad, sent as the text. */
export function OwnerInput({ field, value, onChange, invalid }: {
  field: TemplateField; value: FieldValue; onChange: (v: FieldValue) => void; invalid: boolean;
}) {
  return (
    <input
      type="text"
      inputMode="numeric"
      autoComplete="off"
      spellCheck={false}
      data-testid={`owner-input-${field.name}`}
      className={cn(fieldInputClassName, "font-mono", invalid && "border-destructive focus:ring-destructive/20")}
      value={value === undefined || value === null ? "" : String(value)}
      placeholder={field.example ? `e.g. ${field.example}` : "digits, like 1234"}
      aria-label={formatVariableName(field.name)}
      aria-invalid={invalid}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
