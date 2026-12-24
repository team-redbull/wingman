"use client";

import { usePathname } from "next/navigation";
import {
  BookOpen, Boxes, ClipboardList, FileCog, GitPullRequest, Layers, LayoutDashboard, LayoutGrid, Link2, Network, Package,
  Scale, ScanSearch, Server, ServerCog, Settings, ShieldAlert, Sprout, type LucideIcon,
} from "lucide-react";
import { useConfigs } from "@/components/configs/use-configs";
import type { PageLink } from "@/lib/command-search/items";
import { unusedCount } from "@/lib/configs";
import { linksOut, type LinkOut } from "@/lib/platforms";
import { shownInRemote, withNetwork } from "@/lib/remote-network";
import type { WorkspaceId } from "@/lib/workspaces";
import { useShownNetwork } from "@/stores/network-store";
import { SidebarExternalLink, SidebarHeading, SidebarLink, SidebarNavList } from "./sidebar-parts";
import { usePlatforms } from "./use-platforms";
import { useWorkspace } from "./use-workspace";

interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  exact?: boolean;
  /** Carries the count of configs nothing uses (ADR-0077). */
  unusedConfigs?: true;
}

interface NavGroup {
  label: string;
  items: NavItem[];
  /** The systems the team keeps apart from Wingman, after the items: their own UIs (ADR-0066). */
  linksOut?: boolean;
}

const HELP: NavGroup = {
  label: "Help",
  items: [
    { label: "Documentation", href: "/docs", icon: BookOpen },
    { label: "Settings", href: "/settings", icon: Settings },
  ],
};

/**
 * Each workspace's entries (ADR-0067). Customers: the tenants' side, all a
 * viewer ever has. Infrastructure: what serves them, an admin's.
 */
const NAV: Record<WorkspaceId, NavGroup[]> = {
  customers: [
    {
      label: "Platform",
      items: [
        { label: "Dashboard", href: "/", icon: LayoutDashboard, exact: true },
        { label: "Clusters", href: "/clusters", icon: Server },
        { label: "Flavors", href: "/specs", icon: Layers },
        { label: "Addons", href: "/addons", icon: Package },
      ],
    },
    {
      label: "Governance",
      items: [
        { label: "Approvals", href: "/approvals", icon: GitPullRequest },
        { label: "Audit", href: "/audit", icon: ClipboardList },
        { label: "Lints", href: "/lints", icon: ShieldAlert },
      ],
    },
    HELP,
  ],
  infrastructure: [
    {
      label: "Infrastructure",
      items: [
        { label: "Overview", href: "/infrastructure", icon: LayoutGrid, exact: true },
        { label: "Customer MCEs", href: "/mces", icon: ServerCog },
        { label: "Seeds & KV Clusters", href: "/seeds", icon: Sprout },
        { label: "Inventory Management", href: "/inventory", icon: Boxes },
        { label: "Policies", href: "/policies", icon: Scale },
        { label: "Configs", href: "/configs", icon: FileCog, unusedConfigs: true },
      ],
    },
    { label: "Tools", items: [{ label: "Quick Links", href: "/quick-links", icon: Link2 }], linksOut: true },
    HELP,
  ],
};

const pagesOf = (groups: NavGroup[]): PageLink[] =>
  groups.flatMap((group) => group.items.map(({ label, href, icon }) => ({ label, href, icon, section: group.label })));

/** Each workspace's pages, for Search (ADR-0080): what the sidebar lists, with its group's name. */
export const NAV_PAGES: Record<WorkspaceId, PageLink[]> = {
  customers: pagesOf(NAV.customers),
  infrastructure: pagesOf(NAV.infrastructure),
};

const withoutHelp = (groups: NavGroup[]) => groups.filter((group) => group !== HELP);

/** Each workspace's pages a start page may be (`lib/start-page.ts`): the sidebar's, without Help's. */
export const START_PAGES: Record<WorkspaceId, PageLink[]> = {
  customers: pagesOf(withoutHelp(NAV.customers)),
  infrastructure: pagesOf(withoutHelp(NAV.infrastructure)),
};

const LINK_OUT_ICONS: Record<LinkOut["id"], LucideIcon> = { segments: Network, "server-scan": ScanSearch };

/** An overview is marked on itself only; every other entry on itself and below. */
function isActive(pathname: string, item: NavItem): boolean {
  return item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(item.href + "/");
}

/**
 * The workspace's groups as the shown network has them: all of them for this
 * network; for another network's copy, its pages only, a group left empty
 * gone, and no link out to this network's systems (ADR-0081).
 */
function groupsShown(groups: NavGroup[], shown: string | null): NavGroup[] {
  if (shown === null) return groups;
  return groups
    .map((group) => ({ ...group, items: group.items.filter((item) => shownInRemote(item.href)), linksOut: false }))
    .filter((group) => group.items.length > 0);
}

/** The sidebar of the workspace the shell shows (`useWorkspace`), for the network shown. */
export function SidebarNav() {
  const pathname = usePathname();
  const workspace = useWorkspace();
  const shown = useShownNetwork();
  const out = linksOut(usePlatforms());
  // Read only where it is shown: the Infrastructure workspace is an admin's
  const unused = unusedCount(useConfigs(workspace === "infrastructure" && shown === null).data?.configs);
  return (
    <SidebarNavList label="Main">
      {groupsShown(NAV[workspace], shown).map((group, index) => (
        <div key={group.label} className="flex flex-col gap-0.5">
          <SidebarHeading label={group.label} first={index === 0} />
          {group.items.map((item) => (
            <SidebarLink
              key={item.href}
              href={withNetwork(item.href, shown)}
              label={item.label}
              icon={item.icon}
              active={isActive(pathname, item)}
              count={item.unusedConfigs ? unused : undefined}
              countLabel="unused"
            />
          ))}
          {group.linksOut && out.map((link) => (
            <SidebarExternalLink key={link.id} href={link.href} label={link.label} icon={LINK_OUT_ICONS[link.id]} />
          ))}
        </div>
      ))}
    </SidebarNavList>
  );
}
