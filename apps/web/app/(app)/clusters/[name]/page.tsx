"use client";

import { Suspense } from "react";
import { useParams } from "next/navigation";
import { ClusterPage } from "@/components/clusters/detail/cluster-page";

/** A cluster's page (components/clusters/detail/). */
export default function ClusterDetailPage() {
  const params = useParams();
  return (
    <Suspense>
      <ClusterPage name={params.name as string} />
    </Suspense>
  );
}
