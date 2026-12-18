"use client";

import Link from "next/link";
import { Hint } from "@/components/common/hint";
import { approvalHref } from "@/lib/approvals";
import { clusterHref } from "@/lib/clusters";
import { cn, plural } from "@/lib/utils";
import type { ConfigItem } from "@/types";

const LINK = "font-mono text-[12px] text-foreground hover:text-primary hover:underline underline-offset-2";

/** One kind of user: a quiet label, then its names inline. */
function Line({ label, testId, children }: { label: string; testId: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] items-baseline gap-3" data-testid={testId}>
      <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">{children}</dd>
    </div>
  );
}

/**
 * Who uses a config (ADR-0077), each linked: the clusters (their NodePools
 * in a hint), the flavors and their versions, the open merge requests, the
 * policies whose `to` it is, and the nodepool defaults.
 */
export function UsedBy({ config }: { config: ConfigItem }) {
  const { clusters, flavors, merge_requests, policies, defaults } = config.used_by;
  const id = `config-${config.path}`;
  return (
    <dl className="grid gap-2 border-t px-4 py-3 pl-11" data-testid={`${id}-used-by`}>
      {clusters.length > 0 && (
        <Line label="Clusters" testId={`${id}-clusters`}>
          {clusters.map((c) => (
            <span key={`${c.site}/${c.mce}/${c.name}`} className="inline-flex items-baseline gap-1">
              <Link href={clusterHref(c)} className={LINK}>{c.name}</Link>
              {c.nodepools.length > 0 && (
                <Hint hint={c.nodepools.join(", ")} label={`${c.name}: its NodePools`} className="text-[11px] text-muted-foreground">
                  {plural(c.nodepools.length, "NodePool")}
                </Hint>
              )}
            </span>
          ))}
        </Line>
      )}
      {flavors.length > 0 && (
        <Line label="Flavors" testId={`${id}-flavors`}>
          {flavors.map((f) => (
            <span key={f.name} className="inline-flex items-baseline gap-1">
              <Link href={`/specs/${encodeURIComponent(f.name)}`} className={LINK}>{f.name}</Link>
              {f.versions.length > 0 && <span className="text-[11px] tabular-nums text-muted-foreground">{f.versions.join(", ")}</span>}
            </span>
          ))}
        </Line>
      )}
      {merge_requests.length > 0 && (
        <Line label="Open MRs" testId={`${id}-merge-requests`}>
          {merge_requests.map((mr) => (
            <Link key={`${mr.repo}-${mr.iid}`} href={approvalHref(mr)} className={cn(LINK, "font-sans")}>
              <span className="font-mono">!{mr.iid}</span> {mr.title}
            </Link>
          ))}
        </Line>
      )}
      {policies.length > 0 && (
        <Line label="Policies" testId={`${id}-policies`}>
          {policies.map((p) => (
            <Link key={p} href="/policies" className={LINK}>{p}</Link>
          ))}
          <span className="text-[11px] text-muted-foreground">replaces another config with it</span>
        </Line>
      )}
      {defaults && (
        <Line label="Defaults" testId={`${id}-defaults`}>
          <span className="text-xs text-muted-foreground">Every new nodepool starts with it</span>
        </Line>
      )}
    </dl>
  );
}
