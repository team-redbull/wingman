# ADR-0080: Search opens from anywhere with Ctrl+K (⌘K on a Mac) or `/`, and finds only what the pages already read for the signed-in role

Date: 2026-12-19
Status: Accepted

## Context

The user (2026-12-19): "Implement the command key [search]. But keep in mind
most of the people use Google Chrome on Windows." Finding a cluster meant
opening Clusters and filtering; a flavor, an add-on or a pending merge
request each had its own page to go through first.

On Chrome for Windows, Ctrl+K is the browser's own "search in the address
bar". A page may take it (`keydown`, `preventDefault`), as GitHub and Slack
do; Chrome lets it. ⌘K on a Windows keyboard is the Windows key and never
reaches the page. On a Mac, Ctrl+K in a field deletes to the end of the line.

## Decision

- **Keys.** Ctrl+K on Windows and Linux, ⌘K on a Mac (never the other one,
  so a Mac keeps Ctrl+K in a field), from anywhere, a field or an editor
  included, taken in the capture phase and from the browser; again closes it.
  `/` opens it outside a field, as on GitHub; a page with its own search box
  takes `/` first (Quick Links). Neither opens over another dialog or sheet.
  The platform is Chrome's `navigator.userAgentData.platform`, else
  `navigator.platform`, else the user agent (`lib/keyboard.ts`); the sidebar's
  Ctrl+B / ⌘B hint reads the same.
- **Discoverable.** A field-like **Search** button in the top bar shows the
  platform's key, `Ctrl K` or `⌘K`, once the browser says which (never ⌘ to a
  Windows user); an icon alone on a phone.
- **What it finds.** Clusters (with their site, an admin's with the MCE too),
  flavors, add-ons, pending merge requests of both services, the sidebar's
  pages, and an admin's actions (New cluster, New flavor, Freeze changes) and
  MCEs and seeds. Before typing: the items last opened (Recent, ids in
  `localStorage`, resolved against what the role may open now), the actions
  and the pages. While typing: grouped by kind, each group's best six (with
  how many more), the group with the best match first; a recent item first
  among equals (`lib/command-search/rank.ts`).
- **No new read.** The palette reads nothing until it opens, and then only the
  pages' own queries under their own keys and `staleTime`s (the Clusters,
  Flavors, Addons and Approvals pages', Infrastructure's MCEs). **Servers are
  left out**: no endpoint lists them by name, serial or BMC cheaply (the
  Inventory overview has counts, a pool's candidates one pool at a time).
- **Roles.** A viewer's items are the Customers workspace's: no KV cluster,
  MCE, seed, Infrastructure page or admin action, whatever a read held
  (ADR-0067, ADR-0068); an admin's MCEs are never read for a viewer.
- **Freezes.** During a whole-platform change freeze New cluster and New flavor
  show disabled with the freeze's hint, as the Overview's buttons (ADR-0079);
  Freeze changes stays open.
- **The dialog.** Base UI's dialog (the repo's; shadcn's Command needs `cmdk`,
  which the repo does not have) traps the focus and closes on Esc; an input
  with `role="combobox"` and `aria-activedescendant` over a `listbox` of
  `group`s; ↑/↓ move, Enter opens. No animation on open or close: it is a
  keyboard's action, many times a day.

## Alternatives rejected

- **`cmdk` (shadcn's Command).** A new dependency for what Base UI's dialog
  and a listbox of about 100 lines give.
- **A search endpoint in day1.** It would read what the pages read already,
  and a second answer per role to keep right.
- **Ctrl+K and ⌘K on every platform.** It would take a Mac field's Ctrl+K.

## Consequences

- One more global key: a page that wants `/` for its own box takes it in the
  capture phase and calls `preventDefault`, as Quick Links does.
- Servers wait for a fleet-wide read by name, serial or BMC.

## Verification

- `apps/web/lib/command-search/keys.test.ts`: the platform detection and the
  keys per platform, in fields and out.
- `apps/web/lib/command-search/rank.test.ts`, `items.test.ts`: matching,
  ranking, grouping, Recent, and a viewer's items.
- `apps/web/e2e/tests/command-search.spec.ts`: Ctrl+K on emulated Chrome for
  Windows (taken from the browser), ⌘K on a Mac, `/`, an admin's and a
  viewer's results, Enter, Esc and a freeze; `quick-links.spec.ts`: its `/`
  stays its own.
