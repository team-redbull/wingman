/**
 * The other networks this Wingman imports (`/api/day1/networks`, ADR-0081):
 * this install's network name and each import's status. Always this
 * network's read, whichever network is shown (lib/network-paths.ts).
 */

import { api } from "@/lib/api-client";
import type { NetworkBoard } from "@/types";

export const networksApi = {
  board: () => api.get<NetworkBoard>("/api/day1/networks"),
};
