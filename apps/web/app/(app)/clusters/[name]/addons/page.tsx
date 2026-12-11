"use client";

import { Suspense } from "react";
import { useParams } from "next/navigation";
import { keyFromParam } from "@/lib/day2";
import { DestinationChartsPage } from "@/components/addons/destination/charts-page";

/** A destination's charts (components/addons/destination/); the segment is its id or a bare name. */
export default function ClusterChartsPage() {
  const params = useParams<{ name: string }>();
  return (
    <Suspense>
      <DestinationChartsPage destinationKey={keyFromParam(params.name)} />
    </Suspense>
  );
}
