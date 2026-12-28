"use client";

import { useParams } from "next/navigation";
import { AdminsOnly } from "@/components/infrastructure/admins-only";
import { McePage } from "@/components/infrastructure/mce/mce-page";

/** One seed's page (ADR-0082), as a Customer MCE's, under Seeds & KV Clusters: an admin's. */
export default function SeedPage() {
  const { name } = useParams<{ name: string }>();
  return (
    <AdminsOnly>
      <McePage name={decodeURIComponent(name)} />
    </AdminsOnly>
  );
}
