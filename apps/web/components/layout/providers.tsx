"use client";

import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { persistQueryClient } from "@tanstack/react-query-persist-client";
import { createSyncStoragePersister } from "@tanstack/query-sync-storage-persister";
import { ThemeProvider } from "next-themes";
import { Suspense, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "sonner";
import { isApiError } from "@/lib/api-client";
import { day1Keys } from "@/lib/api/day1";
import { QUERY_CACHE_KEY, forgetStoredQueries, sameUser } from "@/lib/query-cache";
import { setRequestNetwork } from "@/lib/remote-network";
import { isChangesFrozen } from "@/lib/write-errors";
import { useAuthStore } from "@/stores/auth-store";
import { useShownNetwork } from "@/stores/network-store";
import { NetworkSync } from "./network-sync";

/** Queries never restored from localStorage: what they show must be read now. */
const NOT_PERSISTED = new Set(["approvals", "placement"]);
/**
 * Never kept in localStorage at all: server-scan's fleet rows (2 MB for ~3,100
 * servers, polled every 30 s) would not fit, and the browser's HTTP cache
 * already makes re-reading an unchanged fleet a bodiless 304; nor its
 * architecture diagrams (about 0.7 MB each); nor its Jobs and their logs (a
 * run's state is now or nothing: a stored one would offer Run job while a
 * run goes on).
 */
const NEVER_STORED = new Set(["servers", "architecture", "jobs"]);
const TOO_BIG = (key: readonly unknown[]) => key[0] === "server-scan" && NEVER_STORED.has(String(key[1]));

/** The query cache of one network shown (`null`: this network), its reads tagged with it. */
function networkQueryClient(network: string | null): QueryClient {
  const client: QueryClient = new QueryClient({
    // A write a change freeze refused (ADR-0079): read the freezes now, so the page holds what it refused
    mutationCache: new MutationCache({
      onError: (error) => {
        if (isChangesFrozen(error)) void client.invalidateQueries({ queryKey: day1Keys.policies.freezes });
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 2 * 60 * 1000,   // 2 min — data considered fresh, no refetch
        gcTime: 10 * 60 * 1000,     // 10 min garbage collection
        // Another network's answers are a copy held here: a problem is its answer, and a read its
        // copy does not carry was never sent (lib/network-paths.ts), so neither is asked again
        retry: network === null ? 2 : (count, error) => !isApiError(error) && count < 2,
        refetchOnWindowFocus: false,
        meta: { network },
      },
    },
  });
  return client;
}

/** This network's cache kept in localStorage for minutes; the returned function stops it. */
function persistLocal(queryClient: QueryClient): () => void {
  const persister = createSyncStoragePersister({
    storage: window.localStorage,
    key: QUERY_CACHE_KEY,
  });
  const [unsubscribe] = persistQueryClient({
    queryClient,
    persister,
    // A new build drops what an older one cached (its shapes may differ)
    buster: process.env.WINGMAN_WEB_BUILD,
    maxAge: 10 * 60 * 1000, // 10 minutes
    dehydrateOptions: {
      // An approval's detail is what the reviewer approves (its sha), so it is
      // never restored from storage: a page opened later always shows the
      // branch as it is now, not a diff cached minutes ago. An MCE placement
      // is the MCEs' free pods now (ADR-0050), never minutes-old numbers.
      shouldDehydrateQuery: (query) =>
        query.state.status === "success" && !NOT_PERSISTED.has(String(query.queryKey[0])) && !TOO_BIG(query.queryKey),
    },
  });
  return unsubscribe;
}

/**
 * The app's providers. Each network shown has its own query cache (ADR-0081):
 * switching networks starts the tree again on a new one, so nothing read for
 * one network is ever shown for another, and only this network's cache is
 * kept in localStorage.
 */
export function Providers({ children }: { children: React.ReactNode }) {
  const network = useShownNetwork();
  const queryClient = useMemo(() => networkQueryClient(network), [network]);

  // The API client sends this tree's reads to its network, set before any starts: the
  // children's reads start in their effects, which run after this one
  useLayoutEffect(() => setRequestNetwork(network), [network]);

  // This network's cache is kept in localStorage, another's never
  useEffect(() => (network === null ? persistLocal(queryClient) : undefined), [queryClient, network]);

  // Leaving a network drops its cache and any retry still waiting. Its storage stopped first
  // (effect cleanups run before effects), so the stored copy is not emptied.
  const left = useRef<QueryClient | null>(null);
  useEffect(() => {
    if (left.current !== null && left.current !== queryClient) left.current.clear();
    left.current = queryClient;
  }, [queryClient]);

  // The cache is one user's (lib/query-cache.ts): signing out or in as someone else empties it.
  // The store's own hydration from storage is the same user coming back, not a change.
  useEffect(
    () =>
      useAuthStore.subscribe((state, previous) => {
        if (!useAuthStore.persist.hasHydrated() || sameUser(state.user, previous.user)) return;
        queryClient.clear();
        forgetStoredQueries();
      }),
    [queryClient]
  );

  return (
    <ThemeProvider attribute="class" defaultTheme="dark" enableSystem>
      {/* The shown network follows the URL; it reads the URL, so it renders in the browser only */}
      <Suspense fallback={null}>
        <NetworkSync />
      </Suspense>
      <QueryClientProvider client={queryClient} key={network ?? ""}>
        <TooltipProvider>
          {children}
          <Toaster richColors position="bottom-right" />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  );
}
