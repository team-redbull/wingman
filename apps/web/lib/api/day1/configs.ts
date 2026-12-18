/**
 * day1's configs (`/api/day1/configs`, ADR-0077): every machine config,
 * network template and tuning profile with what uses it, and the merge
 * request that deletes one nothing uses. An admin's only. A delete is
 * guarded by the `last_commit_id` the list was read at (ADR-0006).
 */

import { api } from "@/lib/api-client";
import type { ConfigList, MRDetail, NewConfigCheck, NewConfigRequest } from "@/types";

const CONFIGS = "/api/day1/configs";

export const configsApi = {
  list: () => api.get<ConfigList>(CONFIGS),
  /** What a new machine config's name and Butane break; nothing is written. */
  check: (body: NewConfigRequest) => api.post<NewConfigCheck>(`${CONFIGS}/preview`, body),
  /** Open the MR that adds `mc-files/<name>.bu`; day1 checks again (`422`, `409` when taken). */
  create: (body: NewConfigRequest) => api.post<MRDetail>(CONFIGS, body),
  /** Open the MR that deletes one file nothing uses; day1 checks again (`409 CONFIG_IN_USE`). */
  remove: (path: string, lastCommitId: string | null) => {
    const query = new URLSearchParams({ path, ...(lastCommitId ? { last_commit_id: lastCommitId } : {}) });
    return api.del<MRDetail>(`${CONFIGS}?${query.toString()}`);
  },
};
