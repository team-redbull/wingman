"use client";

import { useId } from "react";
import { Combobox } from "@/components/ui/combobox";
import { START_PAGES } from "@/components/layout/sidebar-nav";
import { useStoredStartPage } from "@/components/layout/use-start-page";
import { WORKSPACE_ENTRY, WORKSPACE_ICONS } from "@/components/layout/workspace-switch";
import { useMounted } from "@/hooks/use-mounted";
import { startPageChoices, startPageOf, startWorkspaceOf, startWorkspaces, workspaceHome } from "@/lib/start-page";
import { cn } from "@/lib/utils";
import type { WorkspaceId } from "@/lib/workspaces";
import { useIsAdmin } from "@/stores/auth-store";

/** Customers or Infrastructure, as the top bar's switch draws them; choosing one starts on its overview. */
function WorkspaceChoice({ value, onChange }: { value: WorkspaceId; onChange: (next: WorkspaceId) => void }) {
  return (
    <div role="group" aria-label="Start in" className="inline-flex items-center gap-0.5 rounded-lg bg-muted p-0.5" data-testid="start-workspace">
      {startWorkspaces(true).map((workspace) => {
        const Icon = WORKSPACE_ICONS[workspace.id];
        const active = workspace.id === value;
        return (
          <button
            key={workspace.id}
            type="button"
            aria-pressed={active}
            title={workspace.description}
            onClick={() => !active && onChange(workspace.id)}
            data-workspace={workspace.id}
            className={cn(WORKSPACE_ENTRY, active ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
          >
            <Icon aria-hidden className={cn("h-3.5 w-3.5", active && "text-primary")} />
            {workspace.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Settings' Start page (ADR-0067's 2026-12-24 amendment): the page a login
 * lands on, in two steps. An admin first picks the workspace, which starts on
 * its overview; then, for either, a page of that workspace from the sidebar's.
 * A viewer has only Customers, so only the page. Kept in this browser as soon
 * as it is chosen; shown once mounted, since it is only known there.
 */
export function StartPageChoice() {
  const mounted = useMounted();
  const admin = useIsAdmin() && mounted;
  const [stored, choose] = useStoredStartPage();
  const current = mounted ? startPageOf(stored, START_PAGES, admin) : null;
  const workspace = current === null ? "customers" : startWorkspaceOf(current, START_PAGES);
  const pageId = useId();

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">The page Wingman opens after you log in.</p>
      {admin && <WorkspaceChoice value={workspace} onChange={(next) => choose(workspaceHome(next))} />}
      <div className="space-y-1.5">
        <label htmlFor={pageId} className="text-xs font-medium text-muted-foreground">
          Page
        </label>
        <Combobox
          id={pageId}
          options={startPageChoices(START_PAGES, workspace)}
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
      </div>
      <p className="text-xs text-muted-foreground" title="A link to a page still opens that page.">
        Kept in this browser.
      </p>
    </div>
  );
}
