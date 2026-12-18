"use client";

import { ConfigsPage } from "@/components/configs/configs-page";
import { AdminsOnly } from "@/components/infrastructure/admins-only";

/** Configs (ADR-0077): every machine config and tuning profile, what uses it, and Delete; an admin's. */
export default function Page() {
  return (
    <AdminsOnly>
      <ConfigsPage />
    </AdminsOnly>
  );
}
