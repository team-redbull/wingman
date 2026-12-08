"use client";

import { useState } from "react";
import { AlertTriangle, ArrowRight, Pencil } from "lucide-react";
import { addonHref, syncSummary } from "@/lib/day2";
import { cn } from "@/lib/utils";
import { inlineYaml, leaves, pathLabel, toYaml } from "@/lib/values";
import { buttonVariants } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DefinitionList } from "@/components/addons/definition-list";
import { FindingsList } from "@/components/addons/findings";
import { IntentLink } from "@/components/common/intent-link";
import { ValuesLevels } from "@/components/addons/values-levels";
import type { CatalogEntry } from "@/types/day2";
import { revisionLabel, type TeamWrites } from "./model";

type View = "table" | "yaml";

function ViewToggle({ view, onView }: { view: View; onView: (view: View) => void }) {
  return (
    <div className="inline-flex shrink-0 rounded-lg border bg-muted/40 p-0.5" role="group" aria-label="View">
      {(["table", "yaml"] as const).map((v) => (
        <button
          key={v}
          type="button"
          onClick={() => onView(v)}
          aria-pressed={view === v}
          className={cn(
            "rounded-md px-2 py-0.5 text-xs font-medium transition-colors",
            view === v ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {v === "table" ? "Table" : "YAML"}
        </button>
      ))}
    </div>
  );
}

/** The Sig values (`operators/<chart>/values.yaml`), as a table of leaves or as YAML. */
function SigValues({ entry, view, onView }: { entry: CatalogEntry; view: View; onView: (view: View) => void }) {
  const values = leaves(entry.default_values);
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <ValuesLevels current="Sig values" path={`operators/${entry.name}/values.yaml`} />
        {values.length > 0 && <ViewToggle view={view} onView={onView} />}
      </div>
      <div className="max-h-[55vh] overflow-auto">
        {values.length === 0 ? (
          <p className="py-4 text-center text-sm italic text-muted-foreground">No Sig values: the chart&apos;s own values apply.</p>
        ) : view === "yaml" ? (
          <pre className="whitespace-pre rounded-lg border bg-muted/50 p-4 font-mono text-xs leading-relaxed">{toYaml(entry.default_values)}</pre>
        ) : (
          <table className="w-full border-collapse text-xs">
            <tbody>
              {values.map(({ path, value }) => (
                <tr key={JSON.stringify(path)} className="border-b border-border/50 last:border-0">
                  <td className="w-2/5 break-all px-3 py-1.5 align-top font-mono font-medium">{pathLabel(path)}</td>
                  <td className="break-all px-3 py-1.5 font-mono text-muted-foreground">{inlineYaml(value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

/** Where the chart comes from: `operators/<chart>/<chart>.yaml`. */
function DeployConfig({ entry }: { entry: CatalogEntry }) {
  const meta = entry.argocd_metadata;
  const noRepoUrl = (
    <span className="inline-flex items-center gap-1 font-sans text-status-warning-fg">
      <AlertTriangle className="h-3 w-3" />
      none in lowercase: every install must give one
    </span>
  );
  return (
    <>
      <p className="text-xs text-muted-foreground">
        <code>operators/{entry.name}/{entry.name}.yaml</code>: where the chart comes from.
      </p>
      <DefinitionList
        items={[
          ["repourl", meta.repourl || noRepoUrl],
          ["chart repo", entry.chart_project ?? "not on this GitLab"],
          ["path", meta.path],
          ["targetRevision", revisionLabel(entry)],
          ["projectNamespace", meta.projectNamespace || "—"],
          ["sync", syncSummary(entry.sync)],
          ["syncPolicy", <pre key="sync" className="whitespace-pre-wrap">{toYaml(meta.syncPolicy) || "—"}</pre>],
          ["fleet default on", entry.fleet_defaults.length > 0 ? entry.fleet_defaults.join(", ") : "—"],
        ]}
      />
    </>
  );
}

/** The chart repo's branches, and the pins per OCP version. */
function Versions({ entry }: { entry: CatalogEntry }) {
  return (
    <>
      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-muted-foreground">Chart repo branches, default first</p>
        {entry.available_versions.length === 0 ? (
          <p className="text-xs text-muted-foreground">None readable{entry.chart_project ? "" : ": the chart repo is unknown"}.</p>
        ) : (
          <ul className="flex flex-wrap gap-1.5">
            {entry.available_versions.map((v, i) => (
              <li key={v} className={cn("rounded-full px-2 py-0.5 font-mono text-xs", i === 0 ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground")}>
                {v}
                {i === 0 && <span className="font-sans"> · default</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="space-y-1.5">
        <p className="text-xs font-semibold text-muted-foreground">Pins per OCP version (ocp-versions/)</p>
        {entry.ocp_version_pins.length === 0 ? (
          <p className="text-xs text-muted-foreground">None: every OCP version gets {revisionLabel(entry)}.</p>
        ) : (
          <DefinitionList items={entry.ocp_version_pins.map((p) => [p.version, p.target_revision ?? "values only"])} />
        )}
      </div>
    </>
  );
}

/** An add-on's page: its fleet defaults, which destinations they reach and each one's overrides (ADR-0053). */
function DefaultsLink({ team, name }: { team: string; name: string }) {
  return (
    <IntentLink href={addonHref(team, name)} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1.5")}>
      Defaults &amp; overrides
      <ArrowRight className="h-3.5 w-3.5" aria-hidden />
    </IntentLink>
  );
}

export interface ChartDialogProps {
  entry: CatalogEntry;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  writes: TeamWrites;
  onEdit: () => void;
}

/** A chart's card opened: its findings, Sig values, deploy config and versions, and the way to edit it. */
export function ChartDialog({ entry, open, onOpenChange, writes, onEdit }: ChartDialogProps) {
  // Kept while the dialog is closed and on the other tabs: it opens again as it was left
  const [view, setView] = useState<View>("table");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="break-words pr-8">{entry.name}</DialogTitle>
          <DialogDescription>
            Team <strong>{entry.team}</strong> · revision <strong className="font-mono">{revisionLabel(entry)}</strong>
          </DialogDescription>
        </DialogHeader>
        <FindingsList findings={entry.warnings} showContext />
        <Tabs defaultValue="values">
          <TabsList>
            <TabsTrigger value="values">Sig values</TabsTrigger>
            <TabsTrigger value="deploy">Deploy config</TabsTrigger>
            <TabsTrigger value="versions">Versions</TabsTrigger>
          </TabsList>
          <TabsContent value="values" className="space-y-2 pt-2">
            <SigValues entry={entry} view={view} onView={setView} />
          </TabsContent>
          <TabsContent value="deploy" className="space-y-3 pt-2">
            <DeployConfig entry={entry} />
          </TabsContent>
          <TabsContent value="versions" className="space-y-3 pt-2">
            <Versions entry={entry} />
          </TabsContent>
        </Tabs>
        <DialogFooter showCloseButton>
          {writes.isAdmin && (
            <button
              type="button"
              onClick={onEdit}
              disabled={Boolean(writes.readOnlyReason)}
              title={writes.readOnlyReason ?? undefined}
              className={cn(buttonVariants({ variant: "outline", size: "sm" }), "gap-1.5")}
            >
              <Pencil className="h-3.5 w-3.5" aria-hidden />
              Edit add-on
            </button>
          )}
          <DefaultsLink team={entry.team} name={entry.name} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
