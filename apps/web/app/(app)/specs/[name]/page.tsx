"use client";

import { useParams } from "next/navigation";
import { FlavorDetail } from "@/components/specs/detail/flavor-detail";

/** A flavor's page (components/specs/detail/). */
export default function SpecDetailPage() {
  const params = useParams();
  return <FlavorDetail specName={params.name as string} />;
}
