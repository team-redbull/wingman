# ADR-0078: The cluster page has one Nodepools tab for sizes, Scale, nodes and the file

Date: 2026-12-18
Status: Accepted (the user, 2026-12-18, after the live demo: "looks good to me, we can start merging"); amends ADR-0062, ADR-0075 and ADR-0038

## Context

A cluster's NodePools were in three places. The **Nodes** tab, an admin's
(ADR-0038), held Scale (ADR-0062: the NodePool sizes, a stepper on each
MCE NodePool's card, one update-nodepool run at a time) and every NodePool's
Machines. The **YAML** tab held the file, read-only or, after **Edit**, its
editor. Since 3.84.0 that editor's Nodepools view shows a card per logical
nodepool with its zones as blocks (ADR-0075's 2026-12-18 amendment), and
since 3.84.1 an existing NodePool's size is fixed there and Scale's
(ADR-0075's second 2026-12-18 amendment), with a link to the Nodes tab in a
new browser tab. The same logical nodepool looked one way while it was
edited and another way while it was scaled, on two tabs.

The user (2026-12-18) accepted one tab for all of it: a card per logical
nodepool, zones as blocks; − / + on a zone scales that one NodePool now;
**Edit nodepools** turns the cards into a draft for one merge request;
Nodepools | YAML stays for the raw file; viewers see the same cards
read-only, with no node names.

## Decision

1. **Overview · Nodepools · Drift · History.** Nodepools replaces the Nodes
   and YAML tabs, for everyone. Old links land on it: `?tab=nodes` on its
   Nodepools view, `?tab=yaml` on its YAML view (`lib/cluster-tabs.ts`
   `requestedTab`, `requestedView`); `clusterTabHref` names it.
2. **Looking (the default).** A card per logical nodepool of the file on
   `main` (ADR-0075 point 8; its zones are the NodePools the file has: a
   zone at 0 has none and is added in Edit). Each zone is a block with its
   size and, when live status is on, its health (`2/2`, a dot: ready, short,
   a problem, updating; details in its tooltip), from live status, which a
   viewer may read too. Its configuration and scale-down policy show
   read-only.
3. **Scale on the zone (ADR-0062, its rules unchanged).** An admin's − / +
   on a zone sets a new size for that one NodePool; the card then shows the
   change (`r760-mtl · az2`, `Replicas 2 → 3 (+1)`) with Cancel and **Scale
   up** or **Scale down**, which opens the same confirmation as before: the
   scale-down choice (the NodePool's own policy, another for this run, or
   the servers picked) and the server picker. One NodePool a run, one run
   per cluster, never queued in Wingman, waiting while an upgrade runs. The
   run shows on the card of the NodePool it scales (its result names it at
   the end; until then the page remembers the NodePool it started it for,
   else the run shows above the cards), its zone with a spinner; every other
   zone waits, a clock in place of its stepper, and why is said once above
   the cards. The components are Scale's own (`components/clusters/scale/*`:
   the stepper, the pending change, the confirmation, the leave choice, the
   server picker, the run card).
4. **Nodes in the zone.** An admin opens a zone (its chevron) to its nodes:
   the NodePool's card as the Nodes tab drew it (Machines, servers, health,
   Uninstall). A viewer gets no chevron and no nodes read (ADR-0038).
5. **Edit nodepools.** An admin's button (the header's **Edit** does the
   same) turns the tab into the draft of one merge request: the editor's
   Nodepools and YAML views (ADR-0075's amendments), framed dashed and
   marked **Draft**. There, an existing NodePool's size is fixed (Scale's,
   outside Edit; its hint says so, with no link), and only what the draft
   adds (a node type, a zone) is stepped. Review & Submit opens the MR.
   Scale (now) and the draft (an MR) never look alike: Scale's stepper is
   in a solid block with health and leads to Scale up/down; the draft is
   dashed, marked, and leads to Review.
6. **What no logical nodepool shows stays as it was.** A NodePool named by
   no rule (an older or imported cluster's, ADR-0075 point 8), and one the
   MCE has that the file does not name, are shown below the cards as the
   Nodes tab showed them: the NodePool sizes (Scale's rows when there are no
   MCE cards) and a card per MCE NodePool with its stepper and its nodes. A
   cluster with no logical nodepool looks exactly as its Nodes tab did.
7. **A KV cluster** keeps its VMs list (ADR-0074) below its NodePools on
   the same tab, an admin's, read only while the tab is open.
8. **Scale off (501)** shows the sizes read-only (the numbers from the
   file), with nothing else in its place.

## Alternatives rejected

- **Keeping the Nodes tab beside the cards**: two pictures of one
  NodePool again, which the user asked to end.
- **Scale in the draft**: an MR cannot carry a size (ADR-0062 decision 5);
  a stepper there would be refused at Review.
- **A stepper that starts the run at once**: every scale is confirmed
  (ADR-0062's 2026-11-16 amendment); the stepper only sets the target.
- **Rewriting the older clusters' NodePools as zone blocks**: they have no
  zone or logical nodepool to group them by (ADR-0075 point 8).

## Consequences

- ADR-0038's "the Nodes tab is an admin's" becomes "a cluster's nodes are an
  admin's": a viewer has the Nodepools tab, with sizes, health and Scale's
  run (without server names), and never its nodes.
- ADR-0062's "Scale is on the Nodes tab" becomes "Scale is on the Nodepools
  tab, on each zone". ADR-0075's Edit cluster is the tab's draft mode.
- The Overview's nodepools card and the upgrade panel open the Nodepools
  tab where they opened the Nodes tab.
- Web only: day1 is unchanged (the reads and routes are the same).

## Verification

`lib/cluster-tabs.test.ts` (the tabs, old links, `clusterTabHref`),
`components/clusters/nodepools/model.test.ts` (the cards' zones, health,
the run's card), and the e2e specs `nodepools-tab.spec.ts` (looking mode,
a zone's Scale and its confirmation, a run on its card with the other zones
waiting, a zone's nodes, Edit nodepools' draft, the YAML view, a viewer's
read-only cards, old links), `cluster-nodes.spec.ts`, `cluster-scale*.spec.ts`
and `kv-cluster-vms.spec.ts` on the tab.
