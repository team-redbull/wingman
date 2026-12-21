"use client";

import { create } from "zustand";

/**
 * The network the app shows (ADR-0081): `null` is this network, a name is
 * another network's imported copy, read-only. Set from the URL by
 * `NetworkSync`; never kept in storage, so a new tab starts from its URL.
 */
interface NetworkState {
  shown: string | null;
  /** The switch is taking the app back to this network: the next URL without `?network=` means it. */
  leaving: boolean;
  show: (network: string | null) => void;
  leave: () => void;
}

export const useNetworkStore = create<NetworkState>()((set) => ({
  shown: null,
  leaving: false,
  show: (shown) => set({ shown, leaving: false }),
  leave: () => set({ leaving: true }),
}));

/** The other network shown, or `null` for this network. */
export function useShownNetwork(): string | null {
  return useNetworkStore((s) => s.shown);
}
