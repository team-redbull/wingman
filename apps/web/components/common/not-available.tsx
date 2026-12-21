"use client";

import { usePathname, useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { useNetworkBoard } from "@/components/layout/use-networks";
import { buttonVariants } from "@/components/ui/button";
import { localLabel } from "@/lib/network-mode";
import { notAvailableText } from "@/lib/network-paths";
import { withNetwork } from "@/lib/remote-network";
import { useNetworkStore } from "@/stores/network-store";

/**
 * What a page, or a card, shows while another network is shown and its copy
 * does not carry this (ADR-0081): never this network's data under the other
 * network's name. The way back is this page on this network.
 */
export function NotAvailable({ network, compact = false }: { network: string; compact?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const home = localLabel(useNetworkBoard().data);
  const back = () => {
    useNetworkStore.getState().leave();
    router.push(withNetwork(`${pathname}${window.location.search}`, null));
  };
  return (
    <EmptyState
      icon={Lock}
      title={notAvailableText(network)}
      description={compact ? undefined : `${network}'s copy holds its clusters, flavors and policies; this is ${home}'s alone.`}
      bordered={!compact}
      data-testid="network-not-available"
      action={
        compact ? undefined : (
          <button type="button" onClick={back} className={buttonVariants({ variant: "outline", size: "sm" })}>
            Open in {home}
          </button>
        )
      }
    />
  );
}
