"use client";

import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { usePolicies } from "@/components/policies/use-policies";
import { Hint } from "@/components/common/hint";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { mcesOver } from "@/lib/policies";
import { withoutArch } from "@/lib/release-tags";
import { isSeed } from "@/lib/workspaces";
import type { Mce } from "@/types";
import { Section } from "./parts";

const NONE = <span className="text-muted-foreground">—</span>;
const VERSIONS_SHOWN = 4;
const UNREAD = "text-status-warning-fg underline decoration-dotted underline-offset-4";

function Fact({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-2.5">
      <dt className="shrink-0 text-xs leading-5 text-muted-foreground">
        {hint ? <Hint hint={hint} className="underline decoration-dotted decoration-muted-foreground/50 underline-offset-4">{label}</Hint> : label}
      </dt>
      <dd className="min-w-0 text-right text-xs leading-5">{children}</dd>
    </div>
  );
}

/** The OpenShift releases a new cluster here may use: the newest few, the rest in the hint. */
function Offers({ versions, problems }: { versions: string[]; problems: string[] }) {
  if (versions.length === 0) {
    return problems.length > 0 ? <Hint hint={problems.join(" ")} className={UNREAD}>none</Hint> : NONE;
  }
  const rest = versions.slice(VERSIONS_SHOWN);
  return (
    <span className="flex flex-wrap items-center justify-end gap-1">
      {versions.slice(0, VERSIONS_SHOWN).map((v) => <span key={v} className="rounded-md bg-muted px-1.5 font-mono text-[11px]">{v}</span>)}
      {rest.length > 0 && <Hint hint={rest.join(", ")} label={`${rest.length} more`} className="text-[11px] text-muted-foreground">+{rest.length}</Hint>}
    </span>
  );
}

/** How the MCE is set up, read-only: a change to it can reach every cluster on it. */
export function MceConfiguration({ mce }: { mce: Mce }) {
  const versions = useQuery({ queryKey: day1Keys.fleet.openshiftVersions(mce.name), queryFn: () => day1Api.fleet.openshiftVersions(mce.name), staleTime: 60_000 });
  const over = mcesOver(usePolicies().data ?? []).get(mce.name);
  const folder = `sites/${mce.site}/mces/${mce.name}`;
  return (
    <Section title="Configuration" testId="mce-configuration">
      <dl className="divide-y">
        <Fact label="OpenShift" hint="The MCE's own version, from version.yaml.">
          <span className="font-mono">{mce.hub_version ? withoutArch(mce.hub_version) : NONE}</span>
        </Fact>
        {!isSeed(mce) && (
          <>
            <Fact label="New clusters start at" hint="The mastertag in the MCE's values.yaml.">
              <span className="font-mono">{mce.default_mastertag ? withoutArch(mce.default_mastertag) : NONE}</span>
            </Fact>
            <Fact label="Offers" hint="The OpenShift releases a new cluster here may use.">
              {versions.error && !versions.data
                ? <Hint hint={versions.error.message} className={UNREAD}>not read</Hint>
                : <Offers versions={versions.data?.versions ?? []} problems={versions.data?.problems ?? []} />}
            </Fact>
          </>
        )}
        {over && (
          <Fact label="Server limit" hint={`From ${over.policies.join(", ")}. Over it: what is there is kept, and no more can be added.`}>
            <span className="font-medium tabular-nums text-status-warning-fg">{over.count} / {over.max}</span>
          </Fact>
        )}
        <Fact label="Folder"><span className="font-mono text-[11px] break-all text-muted-foreground">{folder}</span></Fact>
      </dl>
    </Section>
  );
}
