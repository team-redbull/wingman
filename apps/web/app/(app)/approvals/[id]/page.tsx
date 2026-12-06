"use client";

import { Suspense } from "react";
import { useParams } from "next/navigation";
import { MRDetailContent } from "@/components/approvals/detail/mr-detail";

function MRDetailRoute() {
  const params = useParams();
  return <MRDetailContent id={params.id as string} />;
}

/** A merge request's page (components/approvals/detail/). */
export default function MRDetailPage() {
  return (
    <Suspense>
      <MRDetailRoute />
    </Suspense>
  );
}
