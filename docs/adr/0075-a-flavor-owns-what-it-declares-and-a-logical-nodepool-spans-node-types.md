# ADR-0075: A flavor owns what it declares, the customer owns the rest, and a logical nodepool spans node types with no empty NodePools

Date: 2026-12-17
Status: Accepted (the user, 2026-12-17: "Let's start building it, I am approving"); amended 2026-12-18 (Edit cluster is a Nodepools view and a YAML view of one text, one scale-down policy per logical nodepool, a typed node type; then Edit cluster leaves an existing NodePool's size to Scale, ADR-0062 decision 5: its replicas read-only with a link to the Nodes tab, a stepper only on what the edit adds); amended by ADR-0078 (proposed: Edit cluster is the Nodepools tab's draft mode, Edit nodepools, and the link is gone: Scale is on the same tab)

## Context

A flavor fixes values for every cluster that follows it (ADR-0026), and
drift reports a locked value the cluster file no longer holds (ADR-0036).
Until now nothing stopped an edit from breaking a lock: Edit cluster
(`cluster_file.edit_problems`) checks automation's keys, names, zone labels
and selectors, but nothing of the flavor, so a flavor cluster could be
edited away from its flavor and only drift said so after the MR merged.

The user (2026-12-17) set out how a flavor cluster should behave, thinking
of a cloud provider: "they don't tell me if I need the m6xlarge or m5large,
I am selecting what I can pay for". Customers will get a budget of servers
(the wallet, later), and spend it as they like. A flavor guards only what
its workload needs. The user's example: a `solr` flavor declares two
nodepools, `primary` and `replicas`, with their labels and configs; "for the
rest the customer should select, not me".

Three facts of today shape the decision:

- A logical nodepool (ADR-0072) is **one** node type, one configuration and
  replicas per zone; day1 writes one NodePool per zone, **every zone even at
  0** (`domain/zone_inputs.py` `spread`).
- The flavor's configs and tuning rules (`nodepools[*].configs`, ADR-0029;
  `nodepools[*].tuning_config`, ADR-0061) apply to **every** nodepool of the
  cluster, including ones the customer adds.
- Locks on a single nodepool are **by position** (`nodepools[0].node_labels`),
  which means little once nodepools are added and removed.

## Decision

**1. A flavor owns what it declares; the customer owns the rest.** What a
flavor declares: its logical nodepools (each by name, with its
configuration), its add-ons, and its cluster-wide locks (owners, platform,
image mirrors). The rest is the customer's: which node types each logical
nodepool uses and how many servers each zone gets (every replicas count,
ADR-0026's 2026-12-03 amendment, unchanged), and any other add-on.

**1a. A logical nodepool comes only from the flavor.** The user: "of course
we can create a logical nodepool, but only from the flavor". A flavor
cluster's logical nodepools are its flavor's, at create and through a new
flavor version (which reaches each cluster through its own MR, ADR-0044).
The create form and Edit cluster let the customer add node types to a
logical nodepool and set their counts; neither offers a new logical
nodepool. A cluster that needs a different configuration (a GPU node type,
another network config) needs a flavor that declares that logical nodepool.
A cluster without a flavor is unchanged by this ADR.

**2. An edit may not break the flavor.** Every write of an existing flavor
cluster's file that a person proposes (Edit cluster, the edit of a pending
merge request) is refused when it changes a value the flavor locks, at the
version the cluster is on (ADR-0044). The refusal names the lock. The check
is drift's own comparison (`value_drift`) run on the edited file, and only a
lock the edit breaks is refused: a cluster already drifted can still get
unrelated edits. A locked value changes through the flavor, whose new
version reaches each cluster through its own MR. This replaces ADR-0026's
"a later edit that changes it shows as drift"; drift stays for changes made
outside Wingman.

**3. A flavor's node type is a pre-fill, never a lock.** The user: "99.9% of
my customers don't care". The customer may change it at create and later.

**4. A logical nodepool is a name, one configuration and one or more node
types.**

```
Nodepool primary
  Node type c200-mtl
    c200-mtl       − 2 +      (only when the MCE has the unzoned InfraEnv)
    c200-mtl-az1   − 2 +
    c200-mtl-az2   − 2 +
    c200-mtl-az3   − 0 +
  Node type c203-mtl
    c203-mtl-az1   − 1 +
    c203-mtl-az2   − 0 +
    c203-mtl-az3   − 0 +
  Configuration (every NodePool above)
    node labels, configs (chrony, nm-conf for its hardware, ring buffer…),
    tuning, scale-down policy
```

- On a Customer MCE every node type spreads over the MCE's zones, one row
  each, as today (the user, 2026-12-17). When the MCE also has the node
  type's unzoned InfraEnv (`c200-mtl`, the workflows allow one since
  v0.1.120, for servers with no zone), it adds one more row above the zone
  rows, a NodePool on that InfraEnv with no zone label. The customer sets
  each row's count.
- Each row with a count above 0 is one NodePool, named as ADR-0071 says:
  `<InfraEnv>-<name>` (`c200-mtl-az1-primary`), with the logical
  nodepool's configuration and its zone's label (ADR-0072).
- The customer decides the grouping. Node types that can share one
  configuration go in one logical nodepool; a node type that needs another
  (another network config, a GPU profile) goes in its own logical nodepool.
  Wingman keeps no map from node type to hardware.

**5. No empty NodePool is created.** A row at 0 writes nothing: not at
create, not in a flavor's rollout or sync, not when Edit cluster adds rows.
This replaces ADR-0072's "every zone even at 0". Raising a row from 0 later
adds its NodePool (Edit cluster), it does not change a number.

**6. Wingman deletes only an empty NodePool.** A NodePool scaled to 0 stays.
Wingman offers to delete a NodePool only when it is empty: 0 replicas in the
file and no nodes on the hub. A NodePool with nodes is never deleted from
Wingman (the user: "we can delete a cluster, but a nodepool, it's a bit
weird"). The delete is an MR that removes its entry from the cluster file.
Without live status (`CLUSTER_STATUS_ENABLED=false`) Wingman cannot see the
nodes, so it does not offer the delete.

**7. A logical nodepool's configuration is its flavor's.** Every NodePool of
a logical nodepool gets that nodepool's configuration, as the flavor states
it; the configs and tuning rules (ADR-0029, ADR-0061) keep covering every
NodePool, since every logical nodepool is the flavor's (1a). A NodePool that
belongs to none (an imported or older cluster's, 8) is read as today.

**8. A logical nodepool is recognised by its name.** Its NodePools are the
ones named `<InfraEnv>-<name>` for its name; node types and the number of
NodePools may change, the name does not. Every logical nodepool of a flavor has a
name, unique in the flavor. No new key is written to the cluster file. A cluster whose
NodePools do not follow ADR-0071's names keeps today's positional reading.
Since an empty flavor nodepool has no NodePools at all (5), a flavor
nodepool with no NodePools is not drift; what drifts is a NodePool of it
whose configuration differs.

**9. Add-ons follow the same line.** The flavor's add-ons stay: uninstalling
one from a flavor cluster is refused. The values the flavor sets on them are
a starting point the customer may change. The customer installs any other
add-on. Day2 learns a cluster's flavor add-ons from day1 to refuse the
uninstall.

## Alternatives rejected

- **One NodePool selecting several node types**, as a cloud node group takes
  several instance types: herzi refuses a NodePool that selects from several
  InfraEnvs (herzi v2.0.1, `attribute.go`), and a NodePool has one set of
  machine configs while the network config is per hardware type.
- **A map from node type to its hardware configs**, so one logical nodepool
  could mix hardware: the user chose the simpler rule (4), where the
  customer splits node types that need different configs.
- **Locking the node type in a flavor**: rejected by the user (3).
- **A customer's own logical nodepool**, created in the create form or Edit
  cluster: rejected by the user (1a); a new logical nodepool is a flavor
  change.
- **Refusing to remove a flavor's nodepool**: with no empty NodePools (5),
  a flavor nodepool at 0 everywhere has no NodePools to remove.
- **Deleting a NodePool that has nodes**: rejected by the user (6).

## Consequences

- Edit cluster, the create form, the flavor editor and the cluster page show
  a logical nodepool as the list above. Drift, Sync, Import and a rollout
  group NodePools by name (`domain/logical_pools.py` today groups by node
  type and suffix).
- Scale through update-nodepool (ADR-0062, off) can only change an existing
  NodePool; a row at 0 has none, so raising it is an Edit cluster change.
- Built in stages, each its own release: (a) Edit cluster refuses a broken
  lock; (b) no empty NodePools, and the empty-NodePool delete; (c) several
  node types per logical nodepool, recognised by name, logical nodepools only
  from the flavor; (d) the add-on uninstall guard in day2.

**Open questions:**

- KV clusters: may an unzoned bare-metal InfraEnv (`c300-mtl`) be used as is,
  as one NodePool with no zone rows? (Customer clusters show it as the extra
  no-zone row above the zone rows, 4.)
- Should the empty-NodePool delete be offered without live status, from the
  file's 0 alone? Built first without it (6).

## Verification

To be named per stage as it is built.

- (d), point 9, the add-on uninstall guard (3.82.0): day1's
  `GET /api/day1/clusters/{name}/flavor-addons` and day2's refusal of a
  flavor add-on's removal, with the web's disabled **Remove from this
  cluster**; the tests are listed in
  [ADR-0016's 2026-12-17 amendment](0016-day1-records-addons-and-drift-is-addon-drift.md#amendment-2026-12-17-a-flavors-add-ons-stay-on-its-clusters-adr-0075-point-9).

## Amendment (2026-12-18): Edit cluster's Nodepools view, one policy per logical nodepool, a typed node type

The user (2026-12-18, of Edit cluster on the lab): "The edit page must be
designed better: many words and not good UX/UI." Edit cluster stacked four
panels of sentences (Nodepools, NodePool names, Scale-down policy per
nodepool, and with `DAY1_MULTI_INFRAENV_NODEPOOLS` the InfraEnvs) above the
YAML. It is now two views of one text, **Nodepools** and **YAML**, switched by
a segmented control (Nodepools when the file has a logical nodepool, else
YAML); both write the same text, so a switch keeps every change. The
Nodepools view is a card per logical nodepool: its name and nodes, its one
configuration in a line (configs, tuning profiles, node labels, a lock on
what the flavor locks there), and a row per node type with its zones inline,
each a small block of one width (its zone and its stepper; the user: "wrap
it inside a small block so people can see the divide between them"), dashed
with no NodePool and with an accent border once changed; a zone's NodePool name (kept, never renamed; or the one
raising it adds), what it was, and why it cannot be deleted are in the
zone's tooltip. The NodePools of no logical nodepool (an older cluster's,
point 8) are one line that opens YAML. What a person must still fix (a
NodePool added by hand without its name or zone label, each with its
one-click fix; a removed NodePool with replicas) is a line above both views.
What each control writes is unchanged. The NodePool names panel's suffix
input is gone with the panel (ADR-0071): a NodePool the Nodepools view adds
is named `<InfraEnv>-<name>` (point 8), and one added by hand is named in
YAML, **Name it** writing `<InfraEnv>` when it has no name.

Two decisions:

1. **One scale-down policy per logical nodepool.** The policy is part of a
   logical nodepool's one configuration (point 4), so the editor offers one
   select per logical nodepool and writes it on every NodePool of it (each
   NodePool's `redbull.io/scale-down-policy` annotation, ADR-0062). While its
   NodePools differ the select says **Mixed** until one is chosen; a layout
   it cannot edit on any of them writes none. A NodePool of no logical
   nodepool keeps its policy edited in YAML. A flavor's lock on it
   (`nodepools[<i>].scale_down_policy`) shows the select locked.
2. **Add node type takes a typed node type.** Where the MCE's hub did not
   list its node types (live status off, or the hub unreadable: day1
   answers from the day1 repo, ADR-0072's 2026-12-02 amendment), Add node
   type also takes a node type of the convention typed by name
   (`<flavor>-<size>`, `c200-kv2`), spread over the MCE's zones as New
   Cluster's node type field spreads one (`lib/node-type-choices.ts`). On the
   lab, Edit cluster offered only the node types the MCE's files already use
   and could not take a new one. With the hub's list, its node types are the
   truth and none is typed, as on the create form.

Verification: `components/clusters/edit-nodepools/editor.test.ts` (one
policy per logical nodepool and Mixed, the typed node type's rows, a card's
locks and changes) and the Edit cluster tests of
`e2e/tests/logical-nodepools.spec.ts` (the two views keep one text, a zone's
tooltip, the typed node type, the flavor's locks),
`nodepool-scale-down-policy.spec.ts` and `nodepool-names.spec.ts`.

## Amendment (2026-12-18, later): Edit cluster leaves an existing NodePool's size to Scale

The user (2026-12-18): "assume the scale is on, because it's on in every
place in our production". While Scale is on, an existing NodePool's
replicas change only through the update-nodepool workflow, started from
the cluster page's Nodes tab ([ADR-0062](0062-scale-through-the-update-nodepool-workflow.md)
decision 5), and day1 refuses any edit that changes them
(`replicas_ownership.replicas_changes`). The Nodepools view of 3.84.0 still
showed a − / + on every zone, so a person could raise a zone that already
had a NodePool and was refused only at **Review & Submit**. Edit cluster
now asks for nothing day1 will refuse:

- **An existing NodePool's replicas are read-only** in its zone's block: the
  number where a stepper's number sits (the block keeps its width, so a
  card's numbers line up whether a block steps or not), and in the +
  slot a link to the cluster page's Nodes tab (`?tab=nodes`), opened in a
  new browser tab so the edit stays. Its tooltip adds "Sized by Scale, on
  the Nodes tab". "Existing" is what day1 holds the replicas to: a NodePool
  of the file the edit began from (the file on `main`; day1 holds a review
  edit of a pending merge request to the file on its target branch),
  matched as day1 matches them, by its NodePool (`lib/nodepool-names.ts`
  `entryKey`, day1's `entry_key`: a NodePool named `c200-mtl-az1` is not
  the one the chart derives from that InfraEnv; of one NodePool written
  twice, the first entry).
- **A stepper stays on what the edit adds**: a zone with no NodePool (raising
  it adds one, point 5), a node type added with Add node type, and a
  NodePool the edit added. A zone whose NodePool the edit deleted (point 6)
  is read-only at 0: raising it would size the NodePool `main` has.
- **YAML is unchanged.** Replicas changed there show in the zone's block in
  the warning colour, its tooltip saying day1 refuses it; day1's refusal
  already points to Scale. The line for a removed NodePool with replicas
  ("Scale it to 0 first") links to the Nodes tab too.
- No setting is read: Scale is taken as on, as everywhere it runs. The
  scale-down policy select stays on each card: it is configuration, the
  default update-nodepool reads.

Verification: `components/clusters/edit-nodepools/scale-owned.test.ts`
(existing against added, a pending merge request held to its target
branch, a renamed NodePool against a derived name, a NodePool written
twice, an added and a deleted zone), `lib/nodepool-names.test.ts`
(`entryKey`), `lib/cluster-tabs.test.ts` (`clusterTabHref`), and
`e2e/tests/logical-nodepools.spec.ts` (an existing zone has no stepper,
its tooltip and its link to the Nodes tab, which opens on Nodes; a changed
one in YAML; added zones stepped; the removed line's link).
