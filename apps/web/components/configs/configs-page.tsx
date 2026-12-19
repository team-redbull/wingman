"use client";

import { useState } from "react";
import { FileCog, Info, Plus } from "lucide-react";
import { FilterPills } from "@/components/clusters/list/filter-pills";
import { FrozenHint } from "@/components/freezes/frozen-hint";
import { useFrozen } from "@/components/freezes/use-freezes";
import { PLATFORM } from "@/lib/freezes";
import { EmptyState } from "@/components/common/empty-state";
import { Hint } from "@/components/common/hint";
import { ProblemList } from "@/components/common/problem-list";
import { SearchBox } from "@/components/common/search-box";
import { PageHeader } from "@/components/infrastructure/page-parts";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { TooltipProvider } from "@/components/ui/tooltip";
import { filterConfigs, GROUPS, isUnused, type ConfigFilter } from "@/lib/configs";
import type { ConfigItem } from "@/types";
import { ConfigRow } from "./config-row";
import { DeleteConfigDialog } from "./delete-config-dialog";
import { NewConfigDialog } from "./new-config-dialog";
import { useConfigFilter, useConfigs } from "./use-configs";

/** One kind's rows under its heading; nothing when the filter leaves none. */
function Group({ title, hint, configs, onDelete }: {
  title: string;
  hint: string;
  configs: ConfigItem[];
  onDelete: (config: ConfigItem) => void;
}) {
  if (configs.length === 0) return null;
  return (
    <section className="grid gap-2" aria-label={title}>
      <h2 className="flex items-center gap-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {title}
        <span className="font-normal tabular-nums normal-case">{configs.length}</span>
        <Hint hint={hint} label={`About ${title}`}>
          <Info aria-hidden className="size-3.5" />
        </Hint>
      </h2>
      <ul className="divide-y rounded-xl border bg-card shadow-sm">
        {configs.map((config) => <ConfigRow key={config.path} config={config} onDelete={() => onDelete(config)} />)}
      </ul>
    </section>
  );
}

function Body({ filter, query, onDelete }: { filter: ConfigFilter; query: string; onDelete: (config: ConfigItem) => void }) {
  const configs = useConfigs();
  if (configs.isLoading) {
    return (
      <div className="grid gap-2" aria-busy="true" data-testid="configs-loading">
        <Skeleton className="h-40 w-full rounded-xl" />
        <Skeleton className="h-24 w-full rounded-xl" />
      </div>
    );
  }
  if (!configs.data) return <ProblemList error={configs.error} title="What uses each config could not be read" />;
  const shown = filterConfigs(configs.data.configs, filter, query);
  if (shown.length === 0) {
    return filter === "unused" && !query ? (
      <EmptyState icon={FileCog} bordered tone="success" title="Every config is in use" description="Each machine config and tuning profile is named by a cluster, a flavor, an open MR, a policy or the defaults." data-testid="configs-none-unused" />
    ) : (
      <EmptyState icon={FileCog} bordered title="No config matches" description="mc-files/ and tuning/ in the day1 repo hold the configs Wingman lists." data-testid="configs-empty" />
    );
  }
  return (
    <div className="grid gap-6">
      {GROUPS.map((group) => (
        <Group key={group.id} title={group.title} hint={group.hint} configs={shown.filter((c) => group.kinds.includes(c.kind))} onDelete={onDelete} />
      ))}
    </div>
  );
}

/**
 * Configs (ADR-0077), in the Infrastructure workspace: every machine config,
 * network template and tuning profile of the day1 repo, with who uses each
 * and when it last changed. One nothing uses is tagged, and Delete opens a
 * merge request another admin approves; nothing is deleted by itself. New
 * machine config adds one the same way, its Butane's version
 * `{OPENSHIFT_VERSION}` (the 2026-12-18 amendment).
 */
export function ConfigsPage() {
  const [filter, setFilter] = useConfigFilter();
  const [query, setQuery] = useState("");
  const [deleting, setDeleting] = useState<ConfigItem | null>(null);
  const [creating, setCreating] = useState(false);
  const configs = useConfigs();
  const all = configs.data?.configs ?? [];
  const unused = all.filter(isUnused).length;
  // A config is the platform's: only a whole-platform freeze holds it (ADR-0079)
  const frozen = useFrozen(PLATFORM);
  return (
    <TooltipProvider delay={300}>
      <div className="p-4 sm:p-6 lg:p-8 max-w-5xl mx-auto space-y-6 animate-in fade-in duration-300">
        <PageHeader title="Configs" subtitle="Machine configs and tuning profiles, and what uses each. One nothing uses can go.">
          <FrozenHint freeze={frozen} testId="config-new-frozen">
            <Button onClick={() => setCreating(true)} disabled={frozen !== null} data-testid="config-new">
              <Plus aria-hidden />
              New machine config
            </Button>
          </FrozenHint>
        </PageHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <FilterPills
            label="Show"
            value={filter}
            onChange={setFilter}
            testId="configs-filter"
            pills={[
              { value: "all", label: "All", count: configs.data ? all.length : undefined },
              { value: "unused", label: "Unused", count: configs.data ? unused : undefined },
            ]}
          />
          <SearchBox value={query} onChange={setQuery} label="Search configs" placeholder="Name, path, cluster or flavor" className="sm:w-72" testId="configs-search" />
        </div>
        <Body filter={filter} query={query} onDelete={setDeleting} />
        {creating && <NewConfigDialog onClose={() => setCreating(false)} />}
        {deleting && <DeleteConfigDialog config={deleting} lastCommitId={configs.data?.last_commit_id ?? null} onClose={() => setDeleting(null)} />}
      </div>
    </TooltipProvider>
  );
}
