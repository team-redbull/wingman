"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { day1Api, day1Keys } from "@/lib/api/day1";
import { startedAgo } from "@/lib/inventory/runs";
import { importOf } from "@/lib/network-mode";
import { useAuthStore } from "@/stores/auth-store";
import { useShownNetwork } from "@/stores/network-store";
import type { NetworkBoard } from "@/types";

/**
 * The last board read, and whose: each network shown has its own cache, and
 * the top bar must not blink while a new one reads it again. Never another
 * user's (an admin's has each import's error in full).
 */
let lastBoard: { user: string | undefined; board: NetworkBoard } | undefined;

const signedInUser = () => useAuthStore.getState().user?.username;

async function readBoard(): Promise<NetworkBoard> {
  const user = signedInUser();
  const board = await day1Api.networks.board();
  lastBoard = { user, board };
  return board;
}

const placeholderBoard = () => (lastBoard && lastBoard.user === signedInUser() ? lastBoard.board : undefined);

/**
 * This Wingman's network and each network it imports (ADR-0081), everyone's
 * read. Read again each minute, so an import that lands or fails while a
 * page is open shows in the top bar without a reload. A Wingman that imports
 * nothing answers no imports, and the switch is not drawn.
 */
export function useNetworkBoard() {
  const signedIn = useAuthStore((s) => s.user !== null);
  return useQuery<NetworkBoard>({
    queryKey: day1Keys.networks,
    queryFn: readBoard,
    placeholderData: placeholderBoard,
    enabled: signedIn,
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: false,
  });
}

/** Now, in ms, moving every `every` ms while the component is shown: for "synced 4 min ago". */
export function useNow(every = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), every);
    return () => window.clearInterval(id);
  }, [every]);
  return now;
}

/** How old the other network's copy shown is, by when it was built there (`5 min ago`); `null` for this network. */
export function useCopyAge(): string | null {
  const shown = useShownNetwork();
  const board = useNetworkBoard().data;
  const now = useNow();
  const built = shown === null ? null : importOf(board, shown)?.generated_at;
  return built ? startedAgo(Date.parse(built), now) : null;
}
