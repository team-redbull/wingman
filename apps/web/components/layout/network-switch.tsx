"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Globe, Lock } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useNow } from "@/hooks/use-now";
import { localTime } from "@/lib/freezes";
import { importOf, modeHint, modeLine, modeWarns, switchEntries } from "@/lib/network-mode";
import { readOnlyHint } from "@/lib/network-paths";
import { switchTarget, withNetwork } from "@/lib/remote-network";
import { cn } from "@/lib/utils";
import { useNetworkStore, useShownNetwork } from "@/stores/network-store";
import { useNetworkBoard } from "./use-networks";

/** The Select value of this network: never a network name (a DNS label has no underscore). */
const LOCAL = "__local__";

/**
 * Which network the whole app shows (ADR-0081): this one, or one other
 * network's imported copy, never both. Drawn once something is imported (or
 * while another network is shown, so it can be left); everyone may switch.
 * A detail page switches to its list: the cluster or flavor may not exist
 * in the other network.
 *
 * A dropdown, not a row of buttons, so six networks take the top bar's room
 * of one (the user, 2026-12-21). Each other network carries a dot: calm when
 * its copy is current, amber when it is stale, failed or missing.
 */
export function NetworkSwitch() {
  const board = useNetworkBoard().data;
  const shown = useShownNetwork();
  const router = useRouter();
  const pathname = usePathname();
  const entries = switchEntries(board, shown);

  // `?network=<this network's own name>` is this network
  useEffect(() => {
    if (shown === null || board?.network !== shown) return;
    useNetworkStore.getState().leave();
    router.replace(withNetwork(`${pathname}${window.location.search}`, null), { scroll: false });
  }, [board?.network, shown, pathname, router]);

  if (entries.length === 0) return null;
  const choose = (value: string | null) => {
    const network = value === LOCAL || value === null ? null : value;
    if (network === shown) return;
    if (network === null) useNetworkStore.getState().leave();
    router.push(switchTarget(pathname, network));
  };
  const items = entries.map((entry) => ({ value: entry.network ?? LOCAL, label: entry.label }));
  return (
    <Select value={shown ?? LOCAL} onValueChange={choose} items={items}>
      <SelectTrigger
        size="sm"
        aria-label="Network"
        data-testid="network-switch"
        data-network={shown ?? "local"}
        className="max-w-44 gap-1.5 border-transparent bg-muted text-[13px] font-medium dark:bg-muted"
      >
        <Globe aria-hidden className="size-3.5 text-muted-foreground" />
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="start" className="min-w-48">
        {entries.map((entry) => {
          const found = entry.network === null ? undefined : importOf(board, entry.network);
          return (
            <SelectItem key={entry.label} value={entry.network ?? LOCAL} data-network={entry.network ?? "local"}>
              {/* This network has no dot; the same space keeps every name aligned */}
              <span
                aria-hidden
                data-tone={found === undefined ? undefined : modeWarns(found) ? "warning" : "calm"}
                className={cn(
                  "size-1.5 shrink-0 self-center rounded-full",
                  found === undefined ? "invisible" : modeWarns(found) ? "bg-amber-500" : "bg-emerald-500"
                )}
              />
              {entry.label}
            </SelectItem>
          );
        })}
      </SelectContent>
    </Select>
  );
}

/**
 * While another network is shown: one calm line, `network2 · read-only ·
 * synced 4 min ago`, amber when its copy is stale, its last import failed or
 * it has none; the details are its hint.
 */
export function NetworkMode() {
  const board = useNetworkBoard().data;
  const shown = useShownNetwork();
  const now = useNow();
  if (shown === null) return null;
  const found = importOf(board, shown);
  // Until the board answers, the mode alone: no sync time, no warning
  const warns = board !== undefined && modeWarns(found);
  const line = board ? modeLine(shown, found, now) : `${shown} · read-only`;
  const hint = board ? modeHint(shown, found, (iso) => localTime(iso), now) : [readOnlyHint(shown)];
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          render={
            <span
              role="status"
              tabIndex={0}
              data-testid="network-mode"
              data-tone={warns ? "warning" : "calm"}
              aria-label={line}
              className={cn(
                "inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs font-medium ring-1 outline-none focus-visible:ring-2",
                warns
                  ? "bg-amber-500/10 text-amber-800 ring-amber-500/30 dark:text-amber-300"
                  : "bg-sky-500/10 text-sky-800 ring-sky-500/25 dark:text-sky-300"
              )}
            />
          }
        >
          <Lock aria-hidden className="size-3.5 shrink-0" />
          {/* The whole line on a wide screen; on a narrower one the switch beside it names the network,
              and the sync time is in the hint */}
          <span>
            {shown}
            <span className="hidden sm:inline"> · read-only</span>
            <span className="hidden 2xl:inline">{line.slice(`${shown} · read-only`.length)}</span>
          </span>
        </TooltipTrigger>
        <TooltipContent side="bottom" className="max-w-sm text-left leading-relaxed">
          <span className="grid gap-0.5" data-testid="network-mode-hint">
            {hint.map((text) => <span key={text}>{text}</span>)}
          </span>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
