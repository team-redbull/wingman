"use client";

import Link from "next/link";
import { ArrowLeft, Boxes, ServerCog, Sprout } from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { ProblemList } from "@/components/common/problem-list";
import { Chip, MceProblems, OffConvention } from "@/components/infrastructure/page-parts";
import { useMces } from "@/components/infrastructure/use-infrastructure";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { inventoryHref } from "@/lib/inventory/view";
import { isSeed } from "@/lib/workspaces";
import type { Mce } from "@/types";
import { MceClusters } from "./mce-clusters";
import { MceConfiguration } from "./mce-configuration";
import { MceNodes } from "./mce-nodes";

function Header({ mce }: { mce: Mce }) {
  const seed = isSeed(mce);
  return (
    <div className="flex flex-wrap items-start gap-3">
      <Link href={seed ? "/seeds" : "/mces"} aria-label={seed ? "Back to Seeds & KV Clusters" : "Back to Customer MCEs"} className={buttonVariants({ variant: "ghost", size: "icon" })}>
        <ArrowLeft className="h-4 w-4" />
      </Link>
      <div className="min-w-0 flex-1">
        <h1 className="text-2xl font-bold tracking-tight break-all">{mce.name}</h1>
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {seed && <Sprout aria-label="Seed" className="h-3.5 w-3.5 text-status-ready" />}
          {mce.env && <Chip>{mce.env}</Chip>}
          <Chip>{mce.site}</Chip>
          {mce.zone && <Chip>{mce.zone}</Chip>}
          <OffConvention problems={mce.naming_problems} />
        </div>
        <MceProblems mce={mce} />
      </div>
      <Link href={inventoryHref(mce.name)} className={buttonVariants({ variant: "outline", size: "sm" })} title="The servers free for its hosted clusters">
        <Boxes aria-hidden />Inventory
      </Link>
    </div>
  );
}

/**
 * One Customer MCE or one seed (ADR-0082): its own nodes with Add node, the
 * clusters it hosts, and how the day1 repo sets it up, read-only (ADR-0018).
 * The servers free for its hosted clusters are Inventory Management's.
 */
export function McePage({ name }: { name: string }) {
  const mces = useMces();
  const mce = mces.data?.find((m) => m.name === name);
  return (
    <div data-testid="mce-page" className="mx-auto max-w-6xl space-y-5 p-4 animate-in fade-in duration-300 sm:p-6 lg:p-8">
      {mces.isLoading ? (
        <div className="space-y-3"><Skeleton className="h-8 w-72" /><Skeleton className="h-60 w-full rounded-xl" /></div>
      ) : mces.error ? (
        <ProblemList error={mces.error} title="The MCE could not be read from the day1 repo" />
      ) : !mce ? (
        <EmptyState icon={ServerCog} bordered title={`No MCE named ${name}`} description="It is not in the day1 repo." />
      ) : (
        <>
          <Header mce={mce} />
          <MceNodes mce={mce} />
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <MceClusters mce={mce} />
            <MceConfiguration mce={mce} />
          </div>
        </>
      )}
    </div>
  );
}
