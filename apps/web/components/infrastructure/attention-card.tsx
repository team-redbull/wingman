"use client";

import Link from "next/link";
import { useId } from "react";
import { ArrowRight, BellDot, CircleCheck, Info } from "lucide-react";
import { useConfigs } from "@/components/configs/use-configs";
import { Hint } from "@/components/common/hint";
import { CardNote, RowsSkeleton } from "@/components/overview/overview-card";
import { usePolicies } from "@/components/policies/use-policies";
import { attentionItems, type AttentionItem } from "@/lib/configs";
import { cn } from "@/lib/utils";
import { useShownNetwork } from "@/stores/network-store";

/** One thing that wants an admin: its count and words, linking where it is fixed; why in the hint. */
function Item({ item }: { item: AttentionItem }) {
  return (
    <li className="flex items-center gap-1" data-testid={`attention-${item.id}`}>
      <Link
        href={item.href}
        className="group flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1.5 transition-colors duration-150 hover:bg-muted/60"
      >
        <span className={cn("min-w-7 text-right text-lg font-semibold leading-7 tabular-nums", item.tone === "danger" ? "text-red-600 dark:text-red-400" : item.tone === "warning" ? "text-status-warning-fg" : "text-foreground")}>
          {item.count}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm">{item.label}</span>
        <ArrowRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100" />
      </Link>
      <Hint hint={item.hint} label={`About ${item.label}`}>
        <Info aria-hidden className="size-3.5 text-muted-foreground" />
      </Hint>
    </li>
  );
}

/**
 * The Infrastructure overview's Attention card (ADR-0077): one line per
 * thing that wants an admin, each linking where it is fixed. Today the
 * configs nothing uses, and the policies' findings: what is over a limit,
 * the replacements done and those overdue. A list, so later items join it;
 * a source that fails says so in one muted line and the others still show.
 * Another network's copy has no configs: they are not asked for (ADR-0081).
 */
export function AttentionCard() {
  const titleId = useId();
  const configs = useConfigs(useShownNetwork() === null);
  const policies = usePolicies();
  const items = attentionItems(configs.data?.configs, policies.data);
  const loading = configs.isLoading || policies.isLoading;
  const failed = [configs.error && "the configs", policies.error && "the policies"].filter(Boolean);
  return (
    <section aria-labelledby={titleId} className="rounded-xl border bg-card p-5 shadow-sm" data-testid="attention-card">
      <div className="mb-3 flex items-center gap-2">
        <BellDot aria-hidden className="size-4 text-muted-foreground" />
        <h2 id={titleId} className="text-sm font-semibold">Attention</h2>
      </div>
      {loading ? (
        <RowsSkeleton rows={2} className="h-9" />
      ) : items.length === 0 && failed.length === 0 ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="attention-none">
          <CircleCheck aria-hidden className="size-3.5 text-status-ready-fg" />
          Nothing needs you.
        </p>
      ) : (
        <ul className="-mx-2 grid gap-x-6 gap-y-0.5 sm:grid-cols-2">
          {items.map((item) => <Item key={item.id} item={item} />)}
        </ul>
      )}
      {!loading && failed.length > 0 && (
        <CardNote data-testid="attention-unread">{`Could not read ${failed.join(" or ")}: what they would add is missing here.`}</CardNote>
      )}
    </section>
  );
}
