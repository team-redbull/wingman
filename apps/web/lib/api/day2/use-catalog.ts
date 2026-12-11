/**
 * The add-on catalog (`GET /api/day2/addons`), one query wherever it is
 * read: the Addons page lists it, the flavor editor picks add-ons from it,
 * the create form seeds an add-on's values from it, a cluster's add-ons page
 * offers what is not installed, and the clusters list and a cluster's page
 * prefetch it for that page. One key and one `staleTime`, so all of them
 * share one cache entry.
 */

import { queryOptions, useQuery } from "@tanstack/react-query";
import { day2Api, day2Keys } from "./index";

/** The catalog read, for a prefetch (`queryClient.prefetchQuery(catalogQuery)`). */
export const catalogQuery = queryOptions({
  queryKey: day2Keys.catalog.list,
  queryFn: () => day2Api.catalog.list(),
  staleTime: 120_000,
});

/** The catalog; `enabled: false` holds the read back until a form needs it. */
export function useCatalog({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({ ...catalogQuery, enabled });
}
