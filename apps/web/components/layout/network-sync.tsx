"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { networkIn, withNetwork } from "@/lib/remote-network";
import { useNetworkStore } from "@/stores/network-store";

/**
 * The shown network follows the URL (ADR-0081). `?network=network2` shows
 * network2; a page reached without it (a link, a `router.push` that does not
 * carry it) keeps the network shown and gets the parameter back, so a reload
 * keeps it too; going Back to a page without it shows this network again,
 * as that page was, and so does the switch (`leave`). The network changes
 * once the URL has, so the page it lands on is the one that starts again on
 * the new network. Renders nothing; the providers wrap it in `Suspense`, as
 * it reads the URL.
 */
export function NetworkSync() {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const inUrl = networkIn(params);
  const back = useRef(false);

  useEffect(() => {
    const mark = () => {
      back.current = true;
    };
    window.addEventListener("popstate", mark);
    return () => window.removeEventListener("popstate", mark);
  }, []);

  useLayoutEffect(() => {
    const { shown, leaving, show } = useNetworkStore.getState();
    const wentBack = back.current;
    back.current = false;
    if (inUrl !== null) {
      if (inUrl !== shown) show(inUrl);
    } else if (shown !== null) {
      // Back, the switch's way home, or the login: this network; any other link keeps the one shown
      if (wentBack || leaving || pathname === "/login") show(null);
      else router.replace(withNetwork(`${pathname}?${params.toString()}`, shown), { scroll: false });
    }
  }, [inUrl, pathname, params, router]);

  return null;
}
