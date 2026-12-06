"use client";

import { useId } from "react";
import { AlertTriangle, CheckCircle2, RotateCcw, Sparkles } from "lucide-react";
import { Hint } from "@/components/common/hint";
import { cn } from "@/lib/utils";
import type { SpecEntry } from "@/types";
import { inputCls } from "./model";
import type { ClusterName } from "./use-cluster-name";
import type { ClusterWhere } from "./use-cluster-where";
import type { McePlacement } from "./use-mce-placement";

/** Whether the name follows the convention, checked as it is typed (ADR-0014). */
function NamingHint({ where, placed, name }: { where: ClusterWhere; placed: McePlacement; name: ClusterName }) {
  const { trimmedName, namingIssues } = name;
  const { site, mcesLoading, mcesError } = where;
  return (
    <div id="cluster-name-hint" data-testid="naming-hint" className="text-[11px] leading-relaxed">
      {!trimmedName ? (
        <p className="text-muted-foreground">
          Format <span className="font-mono">ocp4-&lt;env&gt;-&lt;name&gt;-&lt;site&gt;-&lt;letter&gt;</span>; the env must be the MCE&apos;s, the letter one of a to z.
        </p>
      ) : namingIssues.length > 0 ? (
        <ul className="text-status-warning-fg space-y-0.5">
          {namingIssues.map((p) => (
            <li key={p} className="flex items-start gap-1.5">
              <AlertTriangle className="h-3 w-3 shrink-0 mt-0.5" />
              <span className="break-words">{p}</span>
            </li>
          ))}
        </ul>
      ) : site && (placed.selectedMce || (!mcesLoading && !mcesError)) ? (
        // Against the pick once there is one; before it, against the site's MCEs of the name's env
        <p className="text-status-ready-fg flex items-center gap-1.5">
          <CheckCircle2 className="h-3 w-3 shrink-0" />
          Follows the naming convention
        </p>
      ) : (
        <p className="text-muted-foreground">Checked against the MCE once Wingman has picked it.</p>
      )}
    </div>
  );
}

/** The cluster's name: day1's suggestion until the person types one (ADR-0040). */
export function NameField({ selectedSpec, where, placed, name }: {
  selectedSpec: SpecEntry; where: ClusterWhere; placed: McePlacement; name: ClusterName;
}) {
  const suggestedWhyId = useId();
  const { nameEdited, setNameEdited, setClusterName, siteChoice } = where;
  const { suggestFor, suggestion, suggestedName, shownName, trimmedName, namingIssues, namePlaceholder } = name;
  return (
    <div className="space-y-1.5 border-t pt-4">
      <label htmlFor="cluster-name" className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
        Cluster Name <span className="text-destructive">*</span>
      </label>
      <input
        id="cluster-name"
        type="text"
        data-testid="cluster-name-input"
        className={cn(inputCls, "font-mono")}
        placeholder={namePlaceholder}
        value={shownName}
        onChange={(e) => {
          setClusterName(e.target.value);
          setNameEdited(true);
        }}
        autoComplete="off"
        spellCheck={false}
        aria-describedby={!nameEdited && suggestedName ? `${suggestedWhyId} cluster-name-hint` : "cluster-name-hint"}
        aria-invalid={namingIssues.length > 0}
      />
      {!nameEdited && suggestedName && (
        <p data-testid="name-suggested" className="flex items-center gap-1 text-[11px] text-muted-foreground">
          <Hint
            descriptionId={suggestedWhyId}
            descriptionTestId="name-suggested-why"
            className="gap-1 hover:text-foreground"
            hint={`Suggested from flavor ${selectedSpec.metadata.name}, ${siteChoice} and the MCE's env, with the next free letter.`}
          >
            <Sparkles className="h-3 w-3 shrink-0" aria-hidden />
            Suggested
          </Hint>
          <span aria-hidden>·</span>
          <span>type to change</span>
        </p>
      )}
      {nameEdited && suggestedName && trimmedName !== suggestedName && (
        <button
          type="button"
          data-testid="use-suggested-name"
          onClick={() => {
            setNameEdited(false);
            setClusterName("");
          }}
          className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
        >
          <RotateCcw className="h-3 w-3" aria-hidden />
          Use the suggested name <span className="font-mono">{suggestedName}</span>
        </button>
      )}
      {!nameEdited && suggestFor && suggestion && !suggestion.name && suggestion.problems.length > 0 && (
        <p data-testid="name-suggestion-problems" className="text-[11px] text-muted-foreground">
          No name to suggest: {suggestion.problems.join("; ")}
        </p>
      )}
      <NamingHint where={where} placed={placed} name={name} />
    </div>
  );
}
