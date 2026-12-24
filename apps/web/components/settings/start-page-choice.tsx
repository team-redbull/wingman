"use client";

import { Combobox } from "@/components/ui/combobox";
import { START_PAGES } from "@/components/layout/sidebar-nav";
import { useStoredStartPage } from "@/components/layout/use-start-page";
import { useMounted } from "@/hooks/use-mounted";
import { startPageOf, startPageOptions } from "@/lib/start-page";
import { useIsAdmin } from "@/stores/auth-store";

/**
 * Settings' Start page (ADR-0067's 2026-12-24 amendment): the page a login
 * lands on, chosen from the sidebar's pages, an admin's by workspace. Kept in
 * this browser as soon as it is chosen; shown once mounted, since it is only
 * known there.
 */
export function StartPageChoice() {
  const mounted = useMounted();
  const admin = useIsAdmin() && mounted;
  const [stored, choose] = useStoredStartPage();
  const current = mounted ? startPageOf(stored, START_PAGES, admin) : null;

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">The page Wingman opens after you log in.</p>
      <Combobox
        options={startPageOptions(START_PAGES, admin)}
        value={current}
        onValueChange={(href) => href && choose(href)}
        placeholder=""
        searchPlaceholder="Search pages…"
        aria-label="Start page"
        data-testid="start-page"
        size="lg"
        className="sm:w-72"
        disabled={!mounted}
      />
      <p className="text-xs text-muted-foreground" title="A link to a page still opens that page.">
        Kept in this browser.
      </p>
    </div>
  );
}
