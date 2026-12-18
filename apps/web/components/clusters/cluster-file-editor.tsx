"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Info, PencilLine } from "lucide-react";
import { Hint } from "@/components/common/hint";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TooltipProvider } from "@/components/ui/tooltip";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { load, offersInfraEnvs } from "@/lib/infra-envs";
import { filePolicies, offersPolicy } from "@/lib/nodepool-policy";
import type { TemplateField } from "@/types";
import { EditChecks } from "./edit-nodepools/edit-checks";
import { InfraEnvsSection } from "./edit-nodepools/infra-envs-section";
import { entriesOf, poolViews } from "./edit-nodepools/model";
import { NodepoolsView } from "./edit-nodepools/nodepools-view";
import { useNodepoolsEditor, type PoolsSource } from "./edit-nodepools/use-nodepools-editor";

type View = "nodepools" | "yaml";

/** The view an edit opens on: Nodepools when the file has a logical nodepool to show (by its NodePools' names), else YAML. */
const firstView = (text: string): View => (poolViews(entriesOf(load(text)), null, null, {}).pools.length > 0 ? "nodepools" : "yaml");

/** Whether the file sets a policy on any NodePool: the policy shows then, whatever the template reads. */
const hasPolicies = (text: string): boolean => Boolean(filePolicies(text)?.some((pool) => pool.policy !== null));

const TRIGGER = "px-3 text-xs transition-colors duration-100";

/** What the draft is, in its mark: nothing is written until the review. */
const DRAFT = "A draft of the cluster file: Review & Submit opens one merge request. Scale works outside Edit.";

/** The Nodepools view's rule, in its info mark. */
const RULE = "Each zone with nodes is a NodePool. A zone at 0 has none. An existing NodePool is sized by Scale, outside Edit.";

/**
 * The cluster file while it is edited, in two views of one text: **Nodepools**
 * (ADR-0072, ADR-0075: a card per logical nodepool, its nodes per zone (an
 * existing NodePool's read-only: Scale sizes it, ADR-0062), its
 * configuration and its one scale-down policy, Add node type, Delete NodePool
 * for an empty one; with `DAY1_MULTI_INFRAENV_NODEPOOLS` each NodePool's
 * InfraEnvs) and **YAML** (the text). Both edit the same text, so switching
 * keeps every change; both views stay mounted. Above them, the checks the
 * edit must still pass (a NodePool added by hand, a removed one, a change
 * the layout did not allow). A **Draft** mark says that nothing is written
 * until Review & Submit, so a size Scale sets now (outside Edit, ADR-0078) is
 * never taken for part of it.
 */
export function ClusterFileEditor({ value, onChange, mce, base, clusterName, source, initialView }: {
  value: string;
  onChange: (text: string) => void;
  mce: string;
  /** The file when the edit began: the NodePools it has keep their names. */
  base: string;
  /** The chart's `clusterName`. */
  clusterName: string;
  /** The cluster, its flavor and its MCE, for the Nodepools view. */
  source: PoolsSource;
  /** The view to open on; else Nodepools when the file has a logical nodepool, YAML when not. */
  initialView?: View;
}) {
  const { data: schema } = useQuery<TemplateField[]>({
    queryKey: day1Keys.specs.templateSchema,
    queryFn: day1Api.specs.templateSchema,
    staleTime: 300_000,
  });
  const [view, setView] = useState<View>(() => initialView ?? firstView(value));
  const [added, setAdded] = useState<Readonly<Record<string, readonly string[]>>>({});
  const [refused, setRefused] = useState<string | null>(null);
  const { cards, others, actions } = useNodepoolsEditor({
    text: value,
    base,
    onChange,
    source,
    added,
    setAdded,
    refuse: setRefused,
    showPolicy: offersPolicy(schema) || hasPolicies(value),
  });
  return (
    <TooltipProvider delay={300}>
      <Tabs value={view} onValueChange={(next) => setView(next as View)} className="gap-0">
        <div className="flex items-center gap-1.5 border-b px-3 py-2">
          <TabsList aria-label="Editor view">
            <TabsTrigger value="nodepools" className={TRIGGER} data-testid="edit-view-nodepools">Nodepools</TabsTrigger>
            <TabsTrigger value="yaml" className={TRIGGER} data-testid="edit-view-yaml">YAML</TabsTrigger>
          </TabsList>
          {view === "nodepools" && (
            <Hint label="How nodepools are written" hint={RULE} className="text-muted-foreground" testId="edit-view-rule">
              <Info className="size-3.5" aria-hidden />
            </Hint>
          )}
          <Hint label="Draft" hint={DRAFT} className="ml-auto" testId="edit-draft">
            <span className="inline-flex items-center gap-1 rounded-full border border-dashed border-primary/50 bg-primary/5 px-2 py-0.5 text-[11px] font-medium text-primary">
              <PencilLine className="size-3" aria-hidden />
              Draft
            </span>
          </Hint>
        </div>
        <EditChecks
          text={value}
          base={base}
          clusterName={clusterName}
          onChange={onChange}
          refused={refused}
          refuse={setRefused}
        />
        <TabsContent value="nodepools" keepMounted>
          <NodepoolsView cards={cards} others={others} actions={actions} onYaml={() => setView("yaml")}>
            {offersInfraEnvs(schema) && <InfraEnvsSection text={value} onChange={onChange} mce={mce} />}
          </NodepoolsView>
        </TabsContent>
        <TabsContent value="yaml" keepMounted>
          <textarea
            aria-label="Cluster file"
            className="block w-full min-h-[500px] resize-y rounded-b-md bg-zinc-950 p-4 font-mono text-xs leading-5 text-zinc-200 focus:outline-none"
            value={value}
            onChange={(e) => {
              setRefused(null);
              onChange(e.target.value);
            }}
            spellCheck={false}
          />
        </TabsContent>
      </Tabs>
    </TooltipProvider>
  );
}
