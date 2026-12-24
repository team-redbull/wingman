"use client";

import { Menu } from "lucide-react";
import { useState } from "react";
import { usePathname } from "next/navigation";
import { UserMenu } from "./user-menu";
import { Brand } from "./brand";
import { EasterEgg } from "./easter-egg";
import { SidebarNav } from "./sidebar-nav";
import { SidebarToggle } from "./sidebar-toggle";
import { SidebarRailContext, useSidebarRailState } from "./use-sidebar-rail";
import { useStartPageLanding } from "./use-start-page";
import { WorkspaceContext, useWorkspaceOfPage } from "./use-workspace";
import { WorkspaceSwitch } from "./workspace-switch";
import { NetworkMode, NetworkSwitch } from "./network-switch";
import { CommandSearch } from "@/components/command-search/command-search";
import { NotAvailable } from "@/components/common/not-available";
import { FreezeBar } from "@/components/freezes/freeze-bar";
import { FreezeButton } from "@/components/freezes/freeze-button";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { shownInRemote } from "@/lib/remote-network";
import { useShownNetwork } from "@/stores/network-store";

/** The desktop sidebar's element: the toggle names it as what it controls. */
const DESKTOP_SIDEBAR_ID = "app-sidebar";

/**
 * Wingman's brand and sidebar. The desktop copy has the toggle to the icon
 * rail; the mobile sheet's has none and is never a rail.
 */
function SidebarContent({ desktop = false }: { desktop?: boolean }) {
  return (
    <div className="flex h-full w-full flex-col border-r border-sidebar-border bg-sidebar">
      <div className="flex shrink-0 items-center pr-3 rail:flex-col rail:pb-1 rail:pr-0">
        <Brand />
        {desktop && <SidebarToggle controls={DESKTOP_SIDEBAR_ID} />}
      </div>
      <div className="flex-1 overflow-x-hidden overflow-y-auto pt-2">
        <SidebarNav />
      </div>
    </div>
  );
}

/**
 * The page, or, while another network is shown, what its copy does not
 * carry said so (ADR-0081): never this network's page under its name.
 */
function ShownPage({ children }: { children: React.ReactNode }) {
  const shown = useShownNetwork();
  const pathname = usePathname();
  if (shown !== null && !shownInRemote(pathname)) {
    return (
      <div className="mx-auto max-w-3xl p-6">
        <NotAvailable network={shown} />
      </div>
    );
  }
  return <>{children}</>;
}

/**
 * The shell: the sidebar of the workspace you are in, the top bar with the
 * switch between the workspaces (admins only, ADR-0067) and between the
 * networks, with the one shown (ADR-0081), the change freeze's bar and
 * button (ADR-0079) and Search (ADR-0080), and the page. A tab opened at
 * Wingman's root goes on to the start page chosen in Settings (ADR-0067).
 *
 * The window scrolls the page, wherever the pointer is: the sidebar and the
 * top bar stick. A box of its own that scrolls (`main` once did) would leave
 * the sidebar unable to scroll the page, and anything placed against the
 * window (a screen reader's `sr-only` line) would stretch it past the shell.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const rail = useSidebarRailState();
  const workspace = useWorkspaceOfPage();
  useStartPageLanding();

  return (
    <WorkspaceContext value={workspace}>
      <div className="flex min-h-screen">
        {/* Desktop sidebar: --app-sidebar-width is the rail's or the full width (globals.css), set before the first paint */}
        <div
          id={DESKTOP_SIDEBAR_ID}
          data-desktop-sidebar
          className="hidden overflow-hidden md:sticky md:top-0 md:flex md:h-screen md:w-(--app-sidebar-width) md:shrink-0 motion-safe:transition-[width] motion-safe:duration-200 motion-safe:ease-out"
        >
          <SidebarRailContext value={rail}>
            <SidebarContent desktop />
          </SidebarRailContext>
        </div>

        {/* Mobile sidebar */}
        <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
          <SheetContent side="left" className="p-0 w-[220px] border-0">
            <SidebarContent />
          </SheetContent>
        </Sheet>

        {/* Main area: clipped sideways (clip, not hidden, keeps the window the scroller and the top bar sticking) */}
        <div className="flex min-w-0 flex-1 flex-col overflow-x-clip">
          {/* Top header — translucent, blurs content scrolling beneath it */}
          <header className="sticky top-0 z-30 flex h-(--app-header) shrink-0 items-center gap-3 border-b border-border bg-background/70 px-4 backdrop-blur-md supports-[backdrop-filter]:bg-background/60">
            <button
              aria-label="Open navigation"
              className="md:hidden inline-flex items-center justify-center rounded-lg hover:bg-muted size-8 text-muted-foreground transition-colors"
              onClick={() => setMobileOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </button>
            <WorkspaceSwitch />
            {/* Which network the app shows, and while it is another's, that it is read-only (ADR-0081) */}
            <NetworkSwitch />
            <NetworkMode />
            {/* The change freeze (ADR-0079): the red bar fills the empty middle, so nothing moves */}
            <FreezeBar />
            {/* Search from anywhere (ADR-0080): Ctrl K, ⌘K on a Mac, or / */}
            <CommandSearch />
            <FreezeButton />
            <UserMenu />
          </header>

          {/* Page content */}
          <main className="min-w-0 flex-1">
            <ShownPage>{children}</ShownPage>
          </main>
        </div>
        <EasterEgg />
      </div>
    </WorkspaceContext>
  );
}
