"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Skeleton } from "@/components/ui/skeleton";
import { AddonsCatalog } from "@/components/addons/catalog/addons-catalog";

function AddonsCatalogRoute() {
  return <AddonsCatalog only={useSearchParams().get("team")} />;
}

/** The add-on catalog (components/addons/catalog/); `?team=` shows one team. */
export default function AddonsPage() {
  return (
    <Suspense fallback={<Skeleton className="m-6 h-64 rounded-xl" />}>
      <AddonsCatalogRoute />
    </Suspense>
  );
}
