"use client";

import {
  GitPullRequest, Layers, Package, Plus, Server, ServerCog, Snowflake, Sprout, type LucideIcon,
} from "lucide-react";
import type { SearchGroupId, SearchItem } from "@/lib/command-search/items";
import type { SearchGroup } from "@/lib/command-search/rank";
import { cn } from "@/lib/utils";

type IconKey = Exclude<SearchGroupId, "recent"> | "seed" | "frozen";

const ICONS: Record<IconKey, LucideIcon> = {
  actions: Plus,
  pages: Plus,
  clusters: Server,
  flavors: Layers,
  addons: Package,
  approvals: GitPullRequest,
  mces: ServerCog,
  seed: Sprout,
  frozen: Snowflake,
};

/** An item's icon: a frozen write's (and Freeze changes') snowflake, a seed's sprout, else its group's. */
function iconKey(item: SearchItem): IconKey {
  if (item.disabled || item.action === "freeze-changes") return "frozen";
  return item.tag === "Seed" ? "seed" : item.group;
}

/** The listbox's option id for the `index`th listed item (`aria-activedescendant` names it). */
export const optionId = (list: string, index: number) => `${list}-option-${index}`;

function Option({ item, id, active, onPoint, onChoose }: {
  item: SearchItem;
  id: string;
  active: boolean;
  onPoint: () => void;
  onChoose: () => void;
}) {
  // A page has its own (the sidebar's)
  const Icon = item.icon ?? ICONS[iconKey(item)];
  const disabled = Boolean(item.disabled);
  return (
    <div
      role="option"
      id={id}
      aria-selected={active}
      aria-disabled={disabled || undefined}
      title={item.disabled ?? undefined}
      data-testid="search-option"
      data-group={item.group}
      // The pointer moving picks the row; a list scrolled under a still pointer does not
      onMouseMove={active ? undefined : onPoint}
      onClick={onChoose}
      className={cn(
        "flex cursor-default items-center gap-2.5 rounded-md px-2.5 py-2 text-sm select-none",
        active && "bg-accent text-accent-foreground",
        disabled && "cursor-not-allowed"
      )}
    >
      <Icon aria-hidden className={cn("size-4 shrink-0 text-muted-foreground", disabled && "text-sky-500")} />
      <span className={cn("min-w-0 truncate", disabled && "text-muted-foreground")}>{item.label}</span>
      {item.tag && (
        <span className="shrink-0 rounded bg-muted px-1 py-px text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
          {item.tag}
        </span>
      )}
      {(item.disabled ?? item.hint) && (
        <span className="ml-auto min-w-0 shrink truncate pl-3 text-xs text-muted-foreground" data-testid="search-option-hint">
          {item.disabled ?? item.hint}
        </span>
      )}
    </div>
  );
}

/**
 * The palette's listbox: each group under its heading (with how many more
 * matches typing more would show), each item one row. `active` is the
 * index of the highlighted row in the order listed.
 */
export function ResultList({ id, groups, active, onPoint, onChoose }: {
  id: string;
  groups: SearchGroup[];
  active: number;
  onPoint: (index: number) => void;
  onChoose: (item: SearchItem) => void;
}) {
  let index = 0;
  return (
    <div role="listbox" id={id} aria-label="Results" className="max-h-[min(60vh,28rem)] overflow-y-auto overscroll-contain p-1.5">
      {groups.map((group) => {
        const heading = `${id}-${group.id}`;
        return (
          <div key={group.id} role="group" aria-labelledby={heading} data-testid={`search-group-${group.id}`} className="pb-1">
            <div id={heading} className="flex items-baseline gap-1.5 px-2.5 pt-2 pb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
              {group.label}
              {group.more > 0 && <span className="font-normal normal-case">+{group.more}</span>}
            </div>
            {group.items.map((item) => {
              const at = index++;
              return (
                <Option
                  key={`${group.id}:${item.id}`}
                  item={item}
                  id={optionId(id, at)}
                  active={at === active}
                  onPoint={() => onPoint(at)}
                  onChoose={() => onChoose(item)}
                />
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
