"use client";

import { useState } from "react";
import jsYaml from "js-yaml";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { isMapping, sameValues } from "@/lib/values";

const NUMBER = /^-?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;

/**
 * An input for one Helm value that keeps its type: a switch for booleans,
 * YAML for lists and maps, text for the rest. Without `onCommit` it is
 * read-only. A list or map that does not parse is not committed, and holds
 * the submit of the form around it (the field's own validity).
 */
export function ValueInput({
  value,
  label,
  onCommit,
}: {
  value: unknown;
  label: string;
  onCommit?: (next: unknown) => void;
}) {
  if (typeof value === "boolean") {
    return (
      <label className="flex items-center gap-2 py-1">
        <Switch size="sm" checked={value} disabled={!onCommit} onCheckedChange={(checked) => onCommit?.(checked)} aria-label={label} />
        <span className="font-mono text-muted-foreground">{String(value)}</span>
      </label>
    );
  }
  if (typeof value === "object" && value !== null) return <YamlValue value={value} label={label} onCommit={onCommit} />;
  return <TextValue value={value} label={label} onCommit={onCommit} />;
}

function display(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

function TextValue({ value, label, onCommit }: { value: unknown; label: string; onCommit?: (next: unknown) => void }) {
  // The type the row started with: "1." on the way to "1.5" must not turn a number into a string.
  const [numeric] = useState(typeof value === "number");
  const parse = (text: string): unknown =>
    numeric && NUMBER.test(text.trim()) ? Number(text) : value === null && text === "" ? null : text;
  const [text, setText] = useState(() => display(value));
  const [last, setLast] = useState(value);
  if (!sameValues(value, last)) {
    setLast(value);
    if (!sameValues(parse(text), value)) setText(display(value));
  }
  return (
    <input
      type="text"
      aria-label={label}
      readOnly={!onCommit}
      value={text}
      placeholder={value === null ? "null" : undefined}
      onChange={(e) => {
        setText(e.target.value);
        onCommit?.(parse(e.target.value));
      }}
      className="w-full min-w-0 rounded bg-transparent px-1 py-1 font-mono transition-colors focus:bg-primary/5 focus:outline-none read-only:cursor-default"
    />
  );
}

function YamlValue({ value, label, onCommit }: { value: object; label: string; onCommit?: (next: unknown) => void }) {
  const dump = (v: unknown) => jsYaml.dump(v, { indent: 2, lineWidth: -1, noRefs: true, flowLevel: Array.isArray(v) && v.every((x) => !isMapping(x) && !Array.isArray(x)) ? 0 : -1 }).trimEnd();
  const [text, setText] = useState(() => dump(value));
  const [last, setLast] = useState<unknown>(value);
  const [error, setError] = useState("");
  if (!sameValues(value, last)) {
    setLast(value);
    setText(dump(value));
    setError("");
  }
  return (
    <div className="w-full space-y-0.5 py-0.5">
      <textarea
        ref={(el) => el?.setCustomValidity(error)}
        aria-label={label}
        readOnly={!onCommit}
        value={text}
        rows={Math.min(8, text.split("\n").length)}
        spellCheck={false}
        onChange={(e) => {
          setText(e.target.value);
          try {
            const next = jsYaml.load(e.target.value);
            setError("");
            // Commit only what parses; keep `last` so the parsed value does not reformat the text.
            setLast(next);
            onCommit?.(next ?? null);
          } catch {
            setError("Invalid YAML");
          }
        }}
        className={cn(
          "w-full resize-y rounded bg-muted/30 px-2 py-1 font-mono text-[11px] leading-relaxed focus:bg-primary/5 focus:outline-none",
          error && "ring-1 ring-destructive/60",
        )}
      />
      {error && <p className="text-[10px] text-destructive">{error}</p>}
    </div>
  );
}
