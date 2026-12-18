"use client";

import { AdminsOnly } from "@/components/infrastructure/admins-only";
import { PoliciesPage } from "@/components/policies/policies-page";

/** Policies (ADR-0076): the platform's limits and replacements, in the Infrastructure workspace; an admin's. */
export default function Page() {
  return (
    <AdminsOnly>
      <PoliciesPage />
    </AdminsOnly>
  );
}
