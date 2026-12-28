"use client";

import { useParams } from "next/navigation";
import { AdminsOnly } from "@/components/infrastructure/admins-only";
import { McePage } from "@/components/infrastructure/mce/mce-page";

/** One Customer MCE's page (ADR-0082): an admin's. */
export default function CustomerMcePage() {
  const { name } = useParams<{ name: string }>();
  return (
    <AdminsOnly>
      <McePage name={decodeURIComponent(name)} />
    </AdminsOnly>
  );
}
