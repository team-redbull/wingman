"use client";

import { useMemo } from "react";
import { useQuery, type QueryKey } from "@tanstack/react-query";
import { newestFirst } from "@/lib/utils";

type Service = "day1" | "day2";

/**
 * One list read from both services, as Approvals and the audit log show it:
 * day1 serves the day1 and specs repos, day2 every team repo.
 */
export interface BothServices<T> {
  /** Both services' items, newest first; each says which repo it is from. */
  all: T[];
  loading: boolean;
  fetching: boolean;
  day1Error: Error | null;
  day2Error: Error | null;
  /** A service failed and the other holds nothing: its problem is the whole answer, so no empty state or count claims the list is empty. */
  unknown: boolean;
}

/** `read` from day1 and day2, cached under `key` for `staleTime` (`dateOf` is a module-level function: the merge is memoized on it). */
export function useBothServices<T>(
  key: (service: Service) => QueryKey,
  read: (service: Service) => Promise<T[]>,
  dateOf: (item: T) => string,
  staleTime: number
): BothServices<T> {
  const day1 = useQuery<T[]>({ queryKey: key("day1"), queryFn: () => read("day1"), staleTime });
  const day2 = useQuery<T[]>({ queryKey: key("day2"), queryFn: () => read("day2"), staleTime });
  const all = useMemo(() => newestFirst([day1.data, day2.data], dateOf), [day1.data, day2.data, dateOf]);
  const loading = day1.isLoading || day2.isLoading;
  return {
    all,
    loading,
    fetching: day1.isFetching || day2.isFetching,
    day1Error: day1.error,
    day2Error: day2.error,
    unknown: !loading && Boolean(day1.error || day2.error) && all.length === 0,
  };
}
