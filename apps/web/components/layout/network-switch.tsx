"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Globe, Lock } from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { localTime } from "@/lib/freezes";
import { importOf, modeHint, modeLine, modeWarns, switchEntries } from "@/lib/network-mode";
import { readOnlyHint } from "@/lib/network-paths";
import { switchTarget, withNetwork } from "@/lib/remote-network";
import { cn } from "@/lib/utils";
import { useNetworkStore, useShownNetwork } from "@/stores/network-store";
import { useNetworkBoard, useNow } from "./use-networks";

const ENTRY =
  "inline-flex items-center rounded-md px-2.5 py-1 text-[13px] font-medium outline-none transition-[color,background-color,box-shadow,transform] duration-150 focus-visible:ring-2 focus-visible:ring-ring/50 motion-safe:active:scale-[0.97]";

/**
 * Which network the whole app shows (ADR-0081): this one, or one other
 * network's imported copy, never both. Drawn once something is imported (or
 * while another network is shown, so it can be left); everyone may switch.
 * A detail page switches to its list: the cluster or flavor may not exist
 * in the other network.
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
  const choose = (network: string | null) => {
    if (network === shown) return;
    if (network === null) useNetworkStore.getState().leave();
    router.push(switchTarget(pathname, network));
  };
  return (
    <div role="group" aria-label="Network" data-testid="network-switch" className="inline-flex items-center gap-0.5 rounded-lg bg-muted p-0.5">
      <Globe aria-hidden className="mx-1 size-3.5 text-muted-foreground" />
      {entries.map((entry) => {
        const active = entry.network === shown;
        return (
          <button
            key={entry.label}
            type="button"
            aria-pressed={active}
            data-network={entry.network ?? "local"}
            onClick={() => choose(entry.network)}
            className={cn(ENTRY, active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
          >
            {entry.label}
          </button>
        );
      })}
    </div>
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
