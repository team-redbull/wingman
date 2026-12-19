"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Info, TriangleAlert } from "lucide-react";
import { Hint } from "@/components/common/hint";
import { Badge } from "@/components/ui/badge";
import type { KvDraft, KvSource } from "@/types";

/** The parts of the file a source gives, joined: `configs · node type · add-ons`. */
function Parts({ parts }: { parts: string[] }) {
  return parts.length > 0 ? <span className="text-xs text-muted-foreground">{parts.join(" · ")}</span> : null;
}

/** One row: who gives what, the details in a hint. */
function Row({ label, testId, hint, children, parts }: {
  label: string; testId: string; hint: string; children: ReactNode; parts: string[];
}) {
  return (
    <div className="contents" data-testid={testId}>
      <dt className="flex min-h-6 items-center gap-1 text-xs font-medium text-muted-foreground">
        {label}
        <Hint hint={hint} label={`About ${label.toLowerCase()}`}>
          <Info aria-hidden className="h-3 w-3" />
        </Hint>
      </dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
        {children}
        <Parts parts={parts} />
      </dd>
    </div>
  );
}

/** The parts with the given source, in words. */
function from(draft: KvDraft, source: KvSource): string[] {
  const { sources } = draft;
  return [
    sources.owner === source && "owner",
    sources.configs === source && "configs",
    sources.tuning === source && "tuning",
  ].filter((part): part is string => Boolean(part));
}

/** The flavor's row: the one it follows, or why it follows none. */
function FlavorRow({ draft }: { draft: KvDraft }) {
  const { flavor, kv_flavor: name, model } = draft;
  if (flavor) {
    const alike = model?.flavor === flavor.name ? ` ${model.name} follows v${model.flavor_version ?? "?"}.` : "";
    const addons = flavor.addons.length > 0 ? ` Add-ons, installed after the merge: ${flavor.addons.join(", ")}.` : "";
    const locked = flavor.locked.length > 0 ? ` Locked: ${flavor.locked.join(", ")}.` : "";
    return (
      <Row
        label="Follows" testId="kv-draft-flavor" parts={flavor.gives}
        hint={`The KV clusters' flavor (DAY1_KV_FLAVOR): its newest version gives what it declares, and the file gets its header.${addons}${locked}${alike}`}
      >
        <Link href={`/specs/${encodeURIComponent(flavor.name)}`} className="font-mono font-semibold text-primary hover:underline" data-testid="kv-draft-flavor-link">
          {flavor.name}
        </Link>
        <Badge variant="outline">v{flavor.version}</Badge>
        {model?.flavor === flavor.name && (
          <span className="text-xs text-muted-foreground" data-testid="kv-draft-flavor-alike">like {model.name}</span>
        )}
      </Row>
    );
  }
  const unreadable = draft.flavor_status === "unreadable";
  return (
    <Row
      label="Flavor" testId="kv-draft-flavor-missing" parts={[]}
      hint={unreadable
        ? `Flavor ${name} exists but cannot be read: fix it on its page before creating.`
        : `DAY1_KV_FLAVOR names the KV clusters' flavor, and none is named ${name}: the file follows no flavor, and ${model ? model.name : "nothing"} gives the rest.`}
    >
      <span className={unreadable ? "text-status-error-fg" : "text-status-warning-fg"}>
        <TriangleAlert aria-hidden className="mr-1 inline h-3.5 w-3.5 align-[-2px]" />
        {unreadable ? <>Flavor <span className="font-mono">{name}</span> can&apos;t be read</> : <>No flavor named <span className="font-mono">{name}</span>{model ? <>: copies <span className="font-mono">{model.name}</span></> : null}</>}
      </span>
    </Row>
  );
}

/**
 * Where a new KV cluster's file comes from (ADR-0069's 2026-12-19
 * amendment): the KV flavor it follows (or that there is none), the seed,
 * and the model KV cluster for what neither gives. Few words; the details
 * wait in each row's hint.
 */
export function KvClusterSources({ draft }: { draft: KvDraft }) {
  const fromModel = from(draft, "model");
  const seedParts = ["name", "zone", "version", ...(draft.sources.infra_env === "seed" ? ["InfraEnv"] : [])];
  return (
    <dl className="grid grid-cols-[5.5rem_1fr] gap-x-3 gap-y-1.5 rounded-lg border bg-muted/20 px-3 py-2" data-testid="kv-draft-sources">
      <FlavorRow draft={draft} />
      <Row label="Seed" testId="kv-draft-seed" parts={seedParts} hint="The seed gives the name (the lowest free id letter), the zone, the versions it offers and its bare-metal pools.">
        <span className="font-mono">{draft.seed}</span>
      </Row>
      {draft.model && fromModel.length > 0 && (
        <Row label="Copies" testId="kv-draft-model" parts={fromModel} hint="The newest KV cluster on the seed (else the site, else any) gives what the flavor does not declare.">
          <span className="font-mono">{draft.model.name}</span>
        </Row>
      )}
    </dl>
  );
}
