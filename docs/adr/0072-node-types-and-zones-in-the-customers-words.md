# ADR-0072: A customer picks a node type and its zones; an InfraEnv is a node type in one zone

Date: 2026-11-27
Status: Accepted; amended 2026-12-17 (a used Agent is no available server)

## Context

The user (2026-11-27): "Node Type instead of InfraEnv for the customer view -
in order to talk in his type of words", and "the node type is r760-mtl but the
person should select and be given 3 different nodepools, 1 for each zone,
where each one contains the same config exactly. The infraenv + zone is just
for customer logic."

What there was:

- **The naming convention** (2026-11-22) names an InfraEnv
  `<flavor>-<size>-<zone>` (`r760-mtl-az1`; `<size>` is `mtl` or
  `kv<cpu>`) and labels it with its zone, `topology.kubernetes.io/zone`, in
  `spec.agentLabels`. InfraEnvs from before it (`dell-r660-site1-128c-1024gb-5tb`)
  name no zone.
- **Two parsers of the convention**: the web's Inventory Management filters
  (`lib/inventory/pool-filter.ts`) and day1's KV cluster create
  (`domain/kv_create.py`, bare metal only). Day1 read each InfraEnv's
  agentLabels (`infra_env_pools`) but never gave the zone to the web:
  `GET /mces/{mce}/infraenvs` lists names only.
- **"Node type" meant something else**: placement's name for the InfraEnv
  (or InfraEnvs, ADR-0064) a nodepool draws from, `node_type()` in
  `mce_capacity`, each candidate's `node_types` in `GET /placement`.
- **The customer's pages** (the Customers workspace, ADR-0067: Clusters,
  Flavors, Add-ons, Approvals, Audit, Lints, and the docs) said "InfraEnv" and
  "Infra Env" wherever a nodepool's servers were named.

## Decision

1. **A node type is an InfraEnv's name without its zone.** Under the
   convention, `r760-mtl-az1`, `r760-mtl-az2` and `r760-mtl-az3` are node
   type `r760-mtl` in zones `az1` to `az3`. A name off the convention is its
   own node type with one zone. The node type is always read from the name
   alone, so a cluster file's NodePools are grouped the same way whether the
   MCE is read or not.
2. **The zone is the hub's label where the hub is read**, the InfraEnv's
   `topology.kubernetes.io/zone` agentLabel, **else the name's**; a legacy
   name without the label has an unnamed zone (shown "one zone").
3. **One parser per side.** Day1's is `wingman_day1.domain.node_types`
   (`parse`, `split`, `zone_of`, `node_types`), which KV create now uses for
   its bare-metal pools; the web's is `apps/web/lib/node-types.ts`, which
   Inventory Management's filters now use. No third regex.
4. **`GET /api/day1/mces/{mce}/node-types`** (admins, 501 when live status
   is off, as `/infraenvs`) gives each node type with its zones,
   `[{name, zones: [{zone, infra_env}]}]`, sorted by name and zones in natural
   order. `/infraenvs` keeps its shape for its callers.
5. **Placement's concept is a server pool.** What placement called a node
   type is a **server pool**: the InfraEnvs a nodepool draws from (a zone of
   a node type, or several InfraEnvs, ADR-0064). `server_pool()`,
   `PoolSupply`, and each candidate's `server_pools` (was `node_types`) in
   `GET /placement`; "node type" has one meaning.
6. **The customer's words.** The Customers workspace and its docs say
   "node type" and "zone"; an InfraEnv is shown as `r760-mtl · az1`. The
   Infrastructure workspace (Inventory Management, MCEs, seeds and KV
   clusters) keeps "InfraEnv", where the objects are the platform's.

### Logical and physical NodePools

7. **A logical nodepool is a node type, one config and replicas per zone.**
   What the customer sees and edits; behind it, one **physical** NodePool per
   zone of that node type on the cluster's MCE, each with exactly the same
   config (configs, node labels, tuning profiles, scale-down policy, name
   suffix), `infraEnvName` its zone's InfraEnv, and its own replicas. Each is
   named `<InfraEnv>[-<suffix>]` (ADR-0071), the suffix the group's:
   `r760-mtl-az1-gpu`, `r760-mtl-az2-gpu`, ... *(Extended 2026-12-18 by
   ADR-0075: a logical nodepool is a name, one config and one or more node
   types; the suffix is the flavor's name for it. See the 2026-12-18
   amendment.)*
8. **The create request carries it; day1 spreads it.** A create's
   `nodepools[i]` may give `node_type` and `zones: [{infra_env, replicas}]`
   (`wingman_day1.domain.zone_inputs`). The flavor's positions, presets,
   locks and ratio stay logical: `nodepools[i]` is the logical nodepool. Day1
   checks it (the zones are InfraEnvs of one node type, each once, replicas
   whole and at least 0, one at least in all; no `infra_env` or other
   InfraEnvs beside `zones`), names each zone's NodePool and finds a clash
   across nodepools, then spreads it into physical nodepools in zone order
   before the render. The template and the cluster file see physical
   nodepools only: **no new key in the cluster file**. A nodepool without
   `zones` is physical, as before. *(Since 2026-12-18 the zones may be of
   several node types, and a logical nodepool may be 0 in every zone; the
   cluster needs one node in all. The 2026-12-18 amendment.)*
9. **Every zone is written, 0 replicas allowed.** The specs template writes
   `replicas: 0` as given (`default(2)` applies only to a missing key),
   placement leaves a 0 out of its needs (the web's `need` and day1's
   `file_needs`), the provision-cluster workflow checks a nodepool's list and
   configs but not its replicas, and HyperShift runs a NodePool at 0. So the
   group always has its full shape, and a zone can grow later without adding
   a NodePool. *(Superseded 2026-12-18 by ADR-0075 point 5: a zone at 0
   writes no NodePool; raising it later adds one. The 2026-12-18 amendment.)*
10. **Locks and the ratio hold per zone.** A flavor's locked `replicas` on a
    logical nodepool fixes every zone's (`zone_inputs.lock_conflicts`); its
    configs, node labels and scale-down policy are the group's one config. A
    ratio (ADR-0040) sizes every zone of a sized nodepool: each zone gets
    `ratio[i] × size`, and the zones grow together. Without a ratio, each zone
    starts at the flavor's preset replicas (else the template's 2) and the
    customer sets each. *(Superseded 2026-12-03: a flavor sets no replicas,
    so neither a lock nor a ratio holds any zone; an older flavor's replicas
    are only where each zone starts. ADR-0040's amendment.)*
11. **A flavor presets a node type, never zones.** `nodepools[i].node_type` is
    a preset (a DNS label that is not an InfraEnv of the convention, and not
    beside an `infra_env`); `zones` are the MCE's and refused at save
    (`zone_inputs.flavor_problems`). A flavor that presets an `infra_env`
    (before node types) still works: that nodepool is physical, in that one
    zone.
12. **Drift, sync and import group by logical nodepool.** The group is read
    from the file's names alone (`wingman_day1.domain.logical_pools`): entries
    whose InfraEnvs are one node type and whose names carry one suffix (a
    derived name has none) are one logical nodepool, in first-seen order; an
    entry named off the rule, or drawing from no InfraEnv, is one alone. A
    flavor position's lock holds on every NodePool of the file's logical
    nodepool there, so a zone-spread cluster shows no false drift, each
    drifted zone is its own line (by its NodePool), and a sync sets every zone
    alike and keeps the group's shape (it adds and removes no NodePool). While
    the file has fewer groups than the flavor has nodepools (a cluster made
    before node types from a flavor that preset one zone's InfraEnv per
    position), each position stays one entry, as before. *(Since 2026-12-18
    a file named after its flavor's logical nodepools is read by name first,
    across node types; this reading is the fallback. The 2026-12-18
    amendment.)*
13. **The create form.** A nodepool's **Node type** picker lists the MCE's
    node types with their zones; a node type in several zones gives a row per
    zone with its replicas (starting at the nodepool's, 0 allowed, read-only
    under a ratio or a lock) and its NodePool's name, and the request carries
    `node_type` and every zone. A node type in one zone is one NodePool, sent
    as that zone's InfraEnv exactly as before. The node types are those of the
    MCE placement picked last: placement checks the servers each zone needs,
    so a new pick has every zone the last needs named and the needs settle.
    Without the MCE's list (live status off, or the read failed) the node type
    is typed with its zone, one NodePool, and the form says so; a flavor's
    older InfraEnv preset is one zone until **Use every zone** spreads it.
    *(The typed fallback is superseded by the 2026-12-02 amendment: without
    live status the list is the day1 repo's, spread over the site's zones, and
    the picker takes a typed node type.)*
14. **The cluster page.** The Node pools card shows a logical nodepool as one
    row (node type, suffix, each zone's replicas) with its NodePools under it;
    Edit cluster's **Nodepools by node type** lists them and says when a
    zone's configuration is no longer the others'. The Scale views, a scale
    run and the uninstall dialog name each NodePool's node type and zone.

### Left for later

- **Editing a logical nodepool's configuration at once** in Edit cluster:
  the YAML editor edits each NodePool, and the panel only warns when zones
  differ; a group-wide edit (configs, labels, tuning, policy written to every
  zone's entry) is the next step.
- **Scale by logical nodepool**: update-nodepool scales one NodePool a run,
  so Scale stays per zone's NodePool.
- **A zone the MCE gains later** gets no NodePool: sync adds none (ADR-0037);
  Edit cluster can add one by hand.
- **Placement per candidate's own zones**: the needs are the last pick's
  zones; day1 resolving a node type's zones on each candidate MCE would let
  MCEs with other zone names compete.
- **Drift lines grouped by logical nodepool** in the web: each zone's
  difference is its own line today, by its NodePool.

## Alternatives rejected

- **The node type from the zone label** (the name less `-<label>`): a cluster
  file has no labels, so its NodePools would group one way on the cluster page
  and another in drift.
- **Changing `/infraenvs` to objects**: every caller and every mocked test
  would change for a field only the create form needs.
- **Keeping placement's "node type"**: the same words would mean `r760-mtl`
  on the form and `r760-mtl-az1 + r760-mtl-az2` in the placement panel.
- **The web spreading the zones** and sending physical nodepools: a flavor's
  locks, presets and ratio name positions, which would no longer be the
  flavor's, and every check would need the group back.
- **A key in the cluster file for the group** (an annotation or a label): the
  file is the chart's values file, and the names already carry the group.
- **Omitting a zone at 0 replicas**: the group's shape would change with its
  size, and a zone grown later would be a new NodePool to add by hand.

## Consequences

- `GET /placement`'s candidates carry `server_pools`, not `node_types`: a
  caller outside the web reading that field must follow
  (`docs/notes/2026-11-12-mce-placement-api.md`).
- An InfraEnv without the zone label and off the convention is one node type
  in one unnamed zone: nothing groups it with another.
- The dev fleet's `ocp4-prod-mce-site1-a` has `r760-mtl` in three zones.
- A specs template that drops a 0 (`default(2, true)`) refuses a create with
  a zone at 0 (`zone_inputs.rendered_problems`, `docs/upgrade/3.69-to-3.70.md`),
  rather than write the template's 2.
- A new cluster's file has more NodePools than its flavor has nodepools: one
  per zone. A 0-replica NodePool is a NodePool still: it shows on the
  cluster page and on the MCE, with no node.
- Two hand-made NodePools of one node type and suffix (an older cluster's
  derived names, `<clusterName>-r760-mtl-az1` and `-az2`) are one logical
  nodepool: a position's lock that held only the first now holds both.

## Verification

- `apps/day1-service/tests/unit/domain/test_node_types.py`: the convention,
  a legacy name, the label over the name, the grouping and its order.
- `apps/day1-service/tests/api/test_status_api.py`: `/node-types` groups an
  MCE's InfraEnvs by zone, 501 when live status is off, 403 for a viewer.
- `apps/web/lib/node-types.test.ts`: the parser, the labels, a node type
  found for an InfraEnv.
- The placement suites (`test_placement_api.py`, `mce-placement.spec.ts`)
  read `server_pools`.
- `apps/day1-service/tests/unit/domain/test_zone_inputs.py`: the spread,
  each zone's replicas, the checks, a locked replicas per zone, the ratio per
  zone, the zone names and a clash, a flavor's node type.
- `apps/day1-service/tests/unit/domain/test_logical_pools.py`: the grouping
  by node type and suffix, a flavor's positions (and an older cluster's),
  drift on a zone-spread file.
- `apps/day1-service/tests/api/test_logical_nodepools_api.py`: a flavor's
  node type, a create written as three NodePools (one at 0), in sync with
  its flavor, two zones' drift by NodePool, a sync; the locked replicas and
  a nodepool with no replica refused.
- `apps/web/lib/zone-form.test.ts`: the form's pick, each zone's replicas,
  the request (a one-zone node type as its InfraEnv, a ratio or a lock in
  every zone, the typed fallback), the names and a clash, the review's
  problems, placement's needs, and the file's grouping.
- The mocked Playwright `logical-nodepools.spec.ts`: the create form's node
  type, zones, names, request and needs; a preset node type with locked
  replicas; an older InfraEnv spread; the typed fallback; the Node pools card
  and Edit cluster's panel.

## Amendment (2026-11-28): each zone's NodePool labels its Nodes with its zone

The naming convention (§3.2: a NodePool "sets `topology.kubernetes.io/zone`
on its Nodes"; §3.3's NodePool example, `nodeLabels: {topology.kubernetes.io/zone: az1}`)
and the platform's upgrade workflow read a NodePool's zone from the day1
entry's `nodeLabels`: the workflow upgrades a cluster as zoned (its zoned
soak) only when a NodePool has one, and rolls NodePools zone by zone only
when every one has one; tenant workloads spread by it
(`topologySpreadConstraints`). 3.70.0 copied one configuration to every zone,
so the NodePools it wrote carried no zone label. KV create already wrote one.

1. **Every NodePool Wingman writes for a convention InfraEnv labels its
   Nodes with that InfraEnv's zone**: each zone of a logical nodepool, a
   one-zone node type, a KV cluster's NodePool. Day1 adds
   `node_labels[topology.kubernetes.io/zone]` before the render, merged with
   the person's node labels (`domain/zone_labels.py`). The zone is the
   name's, which for a convention InfraEnv is the zone its agentLabels carry.
   An InfraEnv off the convention gets none (no zone Wingman can trust at
   create), and a label a person sets there is theirs.
2. **The key is Wingman's.** A request that gives it another value than each
   NodePool's own zone is refused at `nodepools[i].node_labels`, a flavor
   never presets or locks it (refused at save), and the rendered file must
   hold it, else the create is refused naming `docs/upgrade/3.70-to-3.71.md`
   (the specs template must render `node_labels` as `nodeLabels`; the
   reference does).
3. **Never a flavor's drift.** A locked `node_labels` is compared without the
   zone key on a convention entry, so a zone-spread cluster has no false
   drift, and neither has an older cluster without the label. A sync that
   sets drifted node labels writes the flavor's labels with the entry's own
   zone (the file's, else its InfraEnv's), so it never drops one. *(Superseded
   in part by the third 2026-11-28 amendment: the zone key is compared without
   on every entry, and a sync keeps the file's zone label only, never adding
   its InfraEnv's.)*
4. **A sync adds a missing zone label.** Every NodePool of a convention
   InfraEnv whose `nodeLabels` lack its zone gets it from the next sync to
   the flavor, a person's or a new version's rollout, and the sync preview
   says so in its warnings; the drift read lists them as `zone_labels`, apart
   from `value_drift`: Wingman's, the convention's, and the cluster stays in
   sync. Decided for every such NodePool, a logical nodepool's zones and a
   one-zone NodePool alike, since the convention asks it of every NodePool.
   An in-sync cluster is not synced for this alone, and a zone label that
   differs from its InfraEnv's zone is left for a person: Wingman does not
   guess which is right. *(Superseded by the third 2026-11-28 amendment: a
   sync never adds a zone label to an existing NodePool, and the drift read
   lists them as `missing_zone_labels`, to tell; a new NodePool is the fix.)*
5. **The rest of the one configuration** ignores the key: Edit cluster's
   "another configuration than the first zone's" compares node labels
   without it. The create form says each zone's NodePool labels its Nodes
   with its zone, stops the review for a node label that gives the key, and
   the rendered preview shows it; the drift tab names the labels the next sync
   adds, apart from the flavor's drift. *(The drift tab's part is superseded by
   the third 2026-11-28 amendment: it says the NodePools have no zone label,
   which a sync never adds.)*
6. **The Node type dropdown in the convention's words.** An option's value
   stays the node type (`c200-mtl`: the convention's "c200 bare metal across
   all zones is `flavor=c200, size=mtl`"), and its description says what the
   convention means: "bare metal" for `mtl`, "VM · 32 vCPU" for `kv32`, then
   its zones (`lib/node-types.ts` `describeNodeType`). No invented names.

Verified by `test_zone_labels.py` (the label, the refusals, the rendered
guard, drift without the key, a sync's labels), `test_zone_labels_api.py`
(a refused request and flavor; an older file in sync with `zone_labels`, a
sync that adds them) and `test_logical_nodepools_api.py` (each zone's label
in a create); in the web by `lib/node-types.test.ts` (the descriptions),
`lib/zone-form.test.ts` (a zone label the person gives) and the mocked
Playwright `logical-nodepools.spec.ts` (the dropdown's descriptions, the
zone note, the refused label, the drift tab's zone labels, Edit cluster
ignoring the key).

## Amendment (2026-11-28): the convention's exact grammar

The naming convention (kubevirt-workflows `docs/naming-convention.md` §1)
names an InfraEnv `<flavor>-<mtl|kv<cpu>>-<zone>`, where the flavor carries
an optional variant letter (`c200n` an extra NIC, `c200d` an extra disk, `c200x`
another deviation) and the zone is `az<n>`; the platform's workflows parse it
as a flavor that starts with a letter, a positive vCPU count and `az<n>`.
Wingman's two parsers were looser (any lowercase word for the flavor and the
zone, `kv0`), so a name the workflows refuse could group as a node type here.
Both now use the convention's grammar exactly: `^[a-z][0-9a-z]*-(mtl|kv[1-9][0-9]*)-az[1-9][0-9]*$`
(day1 `domain/node_types.py`, the web `lib/node-types.ts`). A variant is
another node type (`c200n-mtl` is not `c200-mtl`), and a name off the grammar
(`c200-mtl-zone-a`) stays a node type of its own in one zone. Verified by
`test_node_types.py` and `lib/node-types.test.ts`.

## Amendment (2026-11-28): an existing NodePool is never relabelled; a new one is the fix

The user (2026-11-28), on the first amendment's item 4 (a sync adds a missing
zone label): "No no, the fix will be create new Nodepool". Changing an
existing NodePool's `nodeLabels` is not safe enough: HyperShift's docs
disagree on whether a NodePool's `nodeLabels` change applies to its Nodes in
place or only to new ones, and under `upgradeType: Replace` a NodePool change
can roll every worker. A cluster made before Wingman labelled zones keeps its
NodePools as they are; zone-labelled Nodes come from a new NodePool.

1. **Wingman never adds, changes or removes the zone label on an existing
   NodePool.** A sync (a person's, a rollout's) adds none where it is missing
   (`sync_effects.sync_edits` sets the drifted values only), and its preview
   says nothing of zone labels. A locked `node_labels` is compared without the
   zone key on every entry, a convention InfraEnv's or not (a flavor never sets
   it, the first amendment's item 2), and a sync that sets drifted node labels
   writes the flavor's labels with the zone label the file has, if it has one
   (`zone_labels.with_own_zone` never adds one), so it never drops one a
   person wrote on an InfraEnv off the convention either.
2. **The drift read tells, it does not fix.** `GET /clusters/{name}/drift`
   lists a cluster's NodePools of a convention InfraEnv whose `nodeLabels` lack
   their zone as `missing_zone_labels: [{nodepool: {index, name}, zone}]`
   (renamed from 3.71.0's `zone_labels`, read only by Wingman's web;
   `zone_labels.zone_labels_missing`), apart from `value_drift`: the cluster
   stays in sync. The drift tab says, in the customer's words, that these
   NodePools were made before Wingman labelled zones, that their Nodes carry
   no zone label, that a sync never changes an existing NodePool, and that a
   new NodePool is the way to zone-labelled Nodes.
3. **A NodePool an edit adds labels its Nodes with its zone.** Modelled on
   ADR-0071's names (`nodepool_names.edit_problems`): an entry whose NodePool
   the old file had, by either name shape, is never checked; one it did not
   have is new, and a new entry of a convention InfraEnv without
   `nodeLabels.topology.kubernetes.io/zone`, or with another value than its
   InfraEnv's zone, is refused (422) saying what to write
   (`zone_labels.edit_problems`, through `cluster_file.edit_problems`: Edit
   cluster's modify and the edit of a pending merge request). Edit cluster's
   **NodePool names** offers **Add its zone label** for such an entry, which
   writes the label into the text as the names panel writes a name (one
   entry's lines, every other line kept, `lib/zone-labels.ts` `withZoneLabel`),
   and says so when the layout is not one it edits. (Since 2026-12-18 the
   offer is a line above Edit cluster's two views, ADR-0075's 2026-12-18
   amendment; a NodePool the Nodepools view adds carries its zone label.)

Creates stay as the first amendment made them: every NodePool Wingman writes
for a convention InfraEnv is labelled. A sync and an import never add a
NodePool (a flavor position the file lacks is a decision for a person, item 12;
an import writes the header only), so no write of theirs needs a zone label.

Verified by `test_zone_labels.py` (no zone label added by a sync, kept when
the file has one, `with_own_zone` never adds one, the missing list, an edit's
new NodePool without or with a wrong zone label refused, an existing one
unchecked) and `test_zone_labels_api.py` (an older file in sync with
`missing_zone_labels`, a sync preview with nothing to change and no zone line,
a drifted sync that writes the flavor's labels alone, an edit's refusal).

## Amendment (2026-12-02): node types and zones without live status

The user (2026-12-02), on the lab's create form: a nodepool's node type was a
free-text box ("e.g. dell-r660-site1-128c-1024gb-5tb", the template schema's
example) saying "Without the MCE's list this nodepool is one NodePool, in the
zone you type", and no zone rows. The lab runs without live status
(`CLUSTER_STATUS_ENABLED=false`: no MCE hub is readable there), so
`GET /mces/{mce}/node-types` was a 501 and decision 13's fallback applied.
Many deployments run without live status, and the user wants a node type to
be one NodePool per zone always: `<node type>-az1`, `-az2`, `-az3`.

What the day1 repo can tell without a hub: no repo keeps the production
InfraEnvs (they live on each MCE), but the naming convention
(kubevirt-workflows `docs/naming-convention.md`) names an InfraEnv
`<flavor>-<mtl|kv<cpu>>-az<N>`, one per node type and zone, shared by its
consumers (AD21); every site has three availability zones (the architecture,
AD8, AD10, AD19), one seed per zone (AD17, `ocp4-<lc>-seed-<site>-<zone>-<id>`),
and KV clusters named `ocp4-<lc>-kv-<site>-<zone>-<id>`.

1. **The node-type read answers with or without the hub, and says from
   where.** With live status the MCE's InfraEnvs are read as before: the
   truth, every zone `confirmed`, nothing inferred added (`source: hub`).
   Without it, or when the hub cannot be read (any `HubError`, an MCE Wingman
   has no token for included), the answer comes from the day1 repo
   (`source: day1`, `application/node_types.py`): the node types of the
   InfraEnvs the MCE's cluster files name (`named_infra_envs.named_by_files`,
   Inventory's own fallback since 3.19.0, now shared), each of the convention
   spread over the site's zones, each zone's InfraEnv the convention's
   `<node type>-<zone>` (`node_types.infra_env_name`), and an InfraEnv off the
   convention its own node type in one unnamed zone, as on the hub. None is
   `confirmed`: nothing was seen on the MCE.
2. **A site's zones, without the hub, are the default zones plus those the
   repo shows** (`domain/site_zones.py`): its seeds' folders, its KV
   clusters' files and the convention InfraEnvs its cluster files name, each
   a zone of the convention (`az<n>`: anything else names no InfraEnv). The
   default zones are `DAY1_DEFAULT_ZONES` (chart `day1.defaultZones`,
   `az1,az2,az3`, the architecture's three AZs), every site's; empty, the
   repo's zones alone. The repo shows the zones a site has onboarded, not
   every zone it has: the lab's site1 has one seed, in `az1`, and the user
   wants three zones there, so the default is the floor, not a fallback.
3. **The contract stays additive.** `GET /mces/{mce}/node-types` keeps its
   list and gains each node type's `source` and each zone's `confirmed`; it no
   longer answers 501 (the test that expected it now expects 200). What is the
   MCE's as a whole, which a list cannot carry (and an empty list must still
   say), is a new read, `GET /mces/{mce}/zones`:
   `{mce, site, source, unread, detail, zones: [{zone, confirmed, seen_in}]}`,
   `unread` saying why the hub was not read (`status-off`, `hub-unreadable`)
   and `seen_in` what shows each zone. `GET /node-types` gives every Customer
   MCE's node types by name (`{name, mces, confirmed}`), each MCE read as
   above: the flavor editor's suggestions (a seed's KV node types are not a
   tenant's). All three are an admin's, as before (ADR-0067); an MCE the repo
   lacks and its hub does not serve is a 404. `/infraenvs` stays the hub's
   alone (Edit cluster's list).
4. **The create form's Node type is always the picker** (supersedes decision
   13's typed fallback). It reads `/node-types` and `/zones`. From the hub, as
   before: the MCE's node types only. From the repo, it also takes a typed
   node type (`lib/node-type-choices.ts`), and a flavor's preset node type the
   list lacks counts as typed: one that follows the convention's node-type
   grammar (`c200-kv2`, `c220-mtl`) is spread over the site's zones like a
   listed one, each zone's InfraEnv `<node type>-<zone>`; any other name (a
   legacy `dell-r660-site1-128c-1024gb-5tb`, or a node type typed with its
   zone) is one NodePool on that name, as before. With no zone known (a site
   and a setting with none), a node type of the convention is refused at the
   field, asking for its zone. A line above the nodepools says the node types
   were not checked on the MCE and why, and the zones; each zone's row shows
   its InfraEnv (and its NodePool when a suffix makes it another name) and,
   quietly, "not checked on the MCE: live status is off" (or "the MCE could not
   be read"). The review dialog lists every InfraEnv the request draws from
   that no hub confirmed, as a warning above the file: a NodePool on an
   InfraEnv the MCE lacks waits for Agents forever. It stops nothing: the MCE
   is the admin's to check, and a zone it lacks can be set to 0. The example
   is `c200-mtl`, no longer the template's legacy `dell-r660-…`. Replicas per
   zone (0 allowed, one at least in all), the ratio, locks and the names are
   decisions 7 to 10 unchanged. The `Combobox` gains `typed` for this.
5. **The flavor editor's node type suggests the fleet's** (`GET /node-types`:
   bare metal or a VM's vCPUs, the MCEs, "from the day1 repo" when no hub
   listed it) in a text field with suggestions (`components/ui/autocomplete.tsx`):
   one not in use yet is typed, and the save's check is as before (a DNS label,
   never an InfraEnv of the convention). Under it: "At create, one NodePool per
   zone of the chosen MCE." (off the convention: one NodePool on that InfraEnv).
   A collapsed nodepool card's line starts with its node type. *(The text
   field is superseded by the 2026-12-03 amendment's item 7: a picker of the
   fleet's node types, the MCEs' and server-scan's; only a node type of the
   convention may be typed.)*

Rejected: the default zones only when the repo shows none (the first plan):
the lab's site1 would get one zone; changing `/node-types` to an object: every
caller and mocked test would change, where two fields and a new read add
without breaking; inferring zones with the hub on: the hub's InfraEnvs are
the truth there, and an inferred zone would be a NodePool on an InfraEnv the
MCE was seen to lack.

Verified by `test_site_zones.py` (zones from seeds, KV clusters and InfraEnv
names, the floor and the empty setting, the spread, a legacy InfraEnv, the
grammar), `test_settings.py` (the setting and its refusals),
`test_node_types_api.py` (200 without live status with `source`, the zones and
their `seen_in`, a convention node type spread, no default zones, an
unreadable hub, the hub path unchanged, the fleet's read, a viewer's 403, an
unknown MCE), `test_status_api.py` (the hub's node types `confirmed`) and the
chart's `test_chart_env_contract.py` (`day1.defaultZones`); in the web by
`lib/node-type-choices.test.ts` (a typed node type spread over the zones, a
legacy or zoned name one NodePool, none with the hub's list, no zone known,
the request, the review's InfraEnvs), `lib/node-types.test.ts` (the node-type
grammar, the fleet's descriptions), `parts.test.ts` (the collapsed line) and
the mocked Playwright `node-types-from-day1.spec.ts` (a listed and a
typed node type in az1 to az3 with the unchecked note and the review's
warning, a legacy name one NodePool, the hub's list as before, the flavor
editor's suggestions); the specs that mocked the 501 now mock day1's answer
without live status and pick or type the node type (`create-from-flavor`,
`flavor-create`, `logical-nodepools` and the others).

## Amendment (2026-12-02): a node type off the convention, split by its Agents' zones (ADR-0073)

Decision 1 makes a name off the convention its own node type in one zone. With
`DAY1_ZONE_LABEL_SPLIT` on and live status, ADR-0073 gives such a node type
the zones its Agents carry (`topology.kubernetes.io/zone`), one NodePool each
on the same InfraEnv, selecting its zone's Agents (`matchAgentLabels`). The
node type is still read from the name alone (decision 1), so this ADR's
grouping holds: a split file's NodePools are one node type, and
`logical_pools` reads each one's zone from its selector, else its zone label
(ADR-0073 decision 7). A logical nodepool's `zones` may give their `zone`
(decision 8's request), each a NodePool on the one InfraEnv. Without the hub
nothing is split: the earlier 2026-12-02 amendment (the day1 repo's node
types) keeps such an InfraEnv one NodePool, unchanged. The two splits never
meet on one node type: a convention name is split by InfraEnv, any other by
label.

## Amendment (2026-12-03): the fleet's node types from server-scan, spares and supply per zone

The user (2026-12-03), on the create form's zones and the flavor editor's node
type: a flavor names the node type, never the replicas ("amount of replicas
I think it's weird to set up before": a flavor says what a cluster is, each
cluster how big, see ADR-0040's amendment); node types are a fixed,
fleet-wide, site-free list, `<flavor>-<mtl|kv<cpu>>`, the site being the
InfraEnv's `redbull.io/site` label and never in the name, and "I think we can
see it from the ServerScanner": every server is named
`ocp-<flavor>-<size>-<site>-<serial>`. The MCE stays chosen by site,
prod or prep and version ("it can be added but should not be the main").
"The nodes that are inside the inventory are for repair and we take them
into consideration. There always should be servers inside each infraenv":
a new cluster's nodes are servers herzi installs from server-scan, so
whether a cluster can be filled is server-scan's question, and the MCE's
free Agents are shown as spares. server-scan is learning each server's zone
(not built: it has no zone field yet), and Wingman must count per zone as
soon as it gives one, per site meanwhile, without another change.

1. **One parser of server names**, beside the InfraEnv's
   (`node_types.parse_server`): `^ocp-<flavor>-<mtl|kv<cpu>>-<site>-<serial>$`,
   the flavor and size the node-type grammar's, the site one word as the
   pool draw's labels take it (`infra_env_pools.POOL_WORD`, ADR-0057's
   3.54.0 amendment), the serial letters and digits. A name off the
   convention (`ocp-dell-r660-site1-128c-1024gb-…`) serves no node type, and
   neither can a site with a dash.
2. **server-scan's servers by node type and site**
   (`domain/server_supply.py`, `GET /node-types/servers[?site=]`, admins):
   `total` (every server of it there, whatever its state) and its available
   servers (`AVAILABLE`, not locked, in maintenance or contested) split
   `ready` and `needs_fix` exactly as Inventory Management splits them
   (`inventory.why_not`, `health_problems`), so the two pages never
   disagree. **Per zone once server-scan says**: a row's `zone` is read when
   present (`ServerRow.zone`, server-scan's `zone` key), a server with one
   counts in that zone, any other in `any_zone`; `zones_known` says whether
   any server has one. Today every count is `any_zone`: a site's. Without
   server-scan, or when it fails, `read: false` and why: unknown, never
   zero. Through the existing port, adapter and cache: no new client, no
   new metric (the fleet rows' `list_server_rows`).
3. **Each zone's spares** (`GET /mces/{mce}/node-types`, each zone's
   `spares`): its free Agents on the MCE (`node_pools.why_not_free`), a
   convention zone's those of its InfraEnv, a split zone's (ADR-0073) its
   `agents.free`. Read in one list of the MCE's Agents of every InfraEnv
   (the live read's short cache); without the hub, or when the Agents cannot
   be listed, `null`, and the node types still answer (the zone-label split,
   which needs the list, fails the read as before).

4. **The create form's zone rows** (both splits, `components/clusters/zone-rows.tsx`):
   a compact table, one row per zone: the zone, its **nodes** (a stepper: −
   and +, the arrow keys, or typed; never below 0; one node at least in the
   nodepool, else the review stops), its **spares** ("—" when not read) and a
   **dot**; under them a footer, `4 nodes in 3 zones · server-scan: 7 c200-mtl
   servers at site1, any zone, for herzi to install` ("; 2 more need a fix"
   when some do; the zones' counts in place of "any zone" once server-scan
   records zones; why when it is unknown). The NodePools themselves (names,
   InfraEnvs, the split's selector and its Agents, what was not checked on
   the MCE) are behind a disclosure, **The NodePools Wingman writes**
   (`components/ui/collapsible.tsx`). A zone-label split (ADR-0073) adds one
   short line, herzi's caveat; its footer says it is filled from its free
   Agents only. Each zone starts at 2, the template's (an older flavor's
   replicas, when it still has some, only as where they start: ADR-0040's
   2026-12-03 amendment). A node type in one zone stays one NodePool on the
   plain replicas input, as before.
5. **Each zone's dot** (`lib/zone-supply.ts`), over the cluster's nodes of
   the node type, every nodepool's, zone by zone: **green** when
   server-scan's available servers cover the zone, its own zone's first and
   those in no zone for every zone's shortfall together (so while server-scan
   records no zone, the site's count against the cluster's nodes, every zone
   alike); **amber** when only the zone's spares would cover it; **red** when
   not even they would; **grey** when server-scan is unknown (not
   configured, failing, or a node type off the convention, which no server
   name carries) and the spares do not settle it. A split InfraEnv's free
   Agents are all it gets (herzi orders it none): amber when they cover the
   zone, else red. The reason is one line, in a tooltip on hover and focus
   and in the dot's accessible name.
6. **Placement is unchanged**: the MCE is chosen by site, prod or prep and
   version, as before; the supply is information beside the pick, never its
   rule. (Corrected 2026-12-04: placement still required as many free Agents
   as the cluster's nodes; its `servers` check now asks only that the MCE has
   the InfraEnvs, ADR-0050's 2026-12-04 amendment.)
7. **The flavor editor's node type is a picker of the fleet's list**
   (supersedes item 5 of the 2026-12-02 amendment's text field with
   suggestions): `GET /node-types` (the MCEs' InfraEnvs, a hub's or the day1
   repo's) merged with `GET /node-types/servers` (server-scan's servers by
   node type and site, every site), one option per node type
   (`lib/fleet-node-types.ts`), each saying its size in the convention's
   words, each site's servers and how many herzi could install (and how many
   need a fix), and the MCEs that have it, "on no MCE yet" for one only
   server-scan has; when server-scan is not read, one line under the field
   says why and no option says "0 servers". A node type the fleet lacks may
   be typed when it follows the convention's node-type grammar
   (`<flavor>-<mtl|kv<cpu>>`); an off-convention name can only be picked
   from the list (an older InfraEnv the fleet read lists, `hp-gen11-site1-64c`,
   still works), and typed it is refused with the reason, as an InfraEnv's
   name is. A saved value the list lacks is kept and noted, never changed.
   The flavor holds no replicas (ADR-0040's 2026-12-03 amendment).

Rejected: **the node type chosen first and Wingman picking the MCE by its
supply** (the user: not the main way; placement stays site, env and
version); **counting the MCE's free Agents toward a new cluster** (they are
the repair buffer, the user's rule); **a zone read from anywhere but
server-scan's row** (a server's zone is where it is cabled, and only
server-scan will know it); **a new server-scan client or read** (the fleet
rows already carry the names); **a dot per zone against the zone's own
nodes while server-scan has no zones** (every server is any zone's, so a
zone-by-zone split of the site's count would be a guess: the cluster's
nodes against the site's count say the same thing honestly); **the details
in every row** (InfraEnv, NodePool name, Agents): the customer's question is
how many nodes in which zone, the rest is Wingman's to write.

Verified by `test_server_supply.py` (the server-name grammar, the node type
and site, available, ready and needing a fix, a server's zone or any zone,
a site), `test_agent_zones.py` (each zone's spares),
`test_server_scan_rows.py` (a row's zone), and
`test_node_type_servers_api.py` (every site's and one site's, the zones once
server-scan records them, server-scan off or failing, a viewer's 403, each
zone's spares, Agents that cannot be listed); in the web by
`lib/zone-supply.test.ts` (the dot's rules with and without server-scan's
zones, the spares, a split InfraEnv, the cluster's needs over nodepools,
the footer's words, the stepper's floor and the one-node rule),
`lib/zone-form.test.ts` (an old flavor's replicas only where each zone
starts) and the mocked Playwright `logical-nodepools.spec.ts` (the steppers,
the dots and their reasons, the footer, the disclosure, every zone at 0),
`zone-label-split.spec.ts` (the split's rows, spares and dots, its herzi
line, its NodePools and Agents behind the disclosure) and
`node-types-from-day1.spec.ts` (spares unknown and the zones not checked
without live status, the flavor editor's picker); the flavor editor's by
`lib/fleet-node-types.test.ts` (the merge, the words with and without
server-scan, what may be typed) and the mocked Playwright
`flavor-editor.spec.ts` (the picker's options, sites and counts, a typed
convention node type, a refused off-convention name, an old listed one).

## Amendment (2026-12-04): a zone shows its available servers

The user (2026-12-04), on the create form's zone rows: "I don't like the
spare explanation". Two shapes were tried in review: a free Agents and a
server-scan column, then one "Free servers" number adding them. The user's
final word (2026-12-05): "call it Available Servers and count only free
Agents in the zone's InfraEnv, herzi's buffer", the dot comparing those alone
with the zone's nodes. The words "spares" and "kept for repairs" leave the
zone rows and the placement panel.

1. **Available servers** (`GET /mces/{mce}/node-types`, each zone's `spares`,
   unchanged in the API): the free Agents in the zone's InfraEnv on the MCE;
   a dash when the MCE is not read.
2. **The dot** (`lib/zone-supply.ts` `zoneStatuses`): **green** when they
   cover the zone's nodes, **red** when not, **grey** when not read. The
   amber "only its spares would cover it" is gone, and server-scan's servers
   no longer decide a zone: they stay the footer's line ("server-scan: 7
   r760-mtl servers at site1, any zone, for herzi to install"). The tooltip:
   "az1 needs 2: 1 available server in r760-mtl-az1, 1 missing."
3. **The placement panel says the same words**: each server pool's detail
   ("r760-mtl-az1: 3 nodes; 2 healthy available servers here"), the rule
   ("its free Agents are its available servers"), and the ranking column
   **Available** (server-scan's usable servers in the MCE's inventory, as
   before). The API's field names (`spares`, `spare`, `spare_detail`,
   `spare_servers`) are unchanged.
4. **Not yet: a wallet.** Each customer seeing how many nodes they can
   install is the user's next step.

Placement's rule is unchanged (ADR-0050's 2026-12-04 amendment). Tests:
`lib/zone-supply.test.ts`, the day1 placement tests' texts, and the mocked
Playwright `logical-nodepools.spec.ts`, `zone-label-split.spec.ts`,
`node-types-from-day1.spec.ts` and `mce-placement.spec.ts`.

## Amendment (2026-12-17): a used Agent is no available server

herzi v2.0.1 labels every Agent ever bound to a tenant cluster
`redbull.io/claimed` and, once it is free again, counts it as *retiring*,
never as supply (herzi `internal/pipeline/attribute.go`; ADR-0057's
2026-12-17 amendment). Placement already left such Agents out of its
available servers (ADR-0050's 2026-11-23 amendment), but a zone's
available servers (`spares`) and a split zone's `agents.free` (ADR-0073)
still counted them: a zone with two used Agents and nothing else read
"2 available servers", green, where herzi had none to give.

- **A zone's available servers leave the used Agents out**, by placement's
  rule and keys (`used_agents.used_label` with
  `WorkflowKeys.used_agent_labels`: `DAY1_EXCLUDED_AGENT_LABELS` when set,
  else `redbull.io/claimed`), passed to the node types' read
  (`StatusService`, `agent_zones.with_spares`).
- **A split zone's `free` leaves them out too** (`agent_zones.split`): a
  used Agent still counts in the zone's `total`, neither `free` nor `bound`.
- No new read and no API change: the field names and shapes are the same;
  only the numbers drop by the used Agents. The column's tooltip and the
  docs say "never a used one".

Tests: `tests/unit/domain/test_agent_zones.py` (a used Agent is no spare
and not free in its zone; only the deployment's keys mark one) and
`tests/api/test_used_agents_api.py` (the node types' spares with herzi's
label and with the setting's keys).

## Amendment (2026-12-17, 3.80.11): a server with no zone is no zone's

server-scan records each server's zone since 7.10.0 (an admin sets it,
`az1` to `az3`), and add-server-to-mce's pool draw now uses it
(team-redbull/workflows `e698f81`, orchestrator v0.1.121): an InfraEnv whose
agentLabels carry `topology.kubernetes.io/zone` draws only the servers
server-scan has in that zone, and never one with no zone (ADR-0057's
2026-12-17 amendment). The 2026-12-03 amendment's item 2 counted a server
with no zone as **any zone's**, which no zoned InfraEnv can now take, and
`zones_known` turned true at the first zoned server, mixing the two.

1. **`no_zone`, not `any_zone`** (`domain/server_supply.py`,
   `GET /node-types/servers`): the available servers server-scan has no zone
   for are counted apart; `zones` are each zone's. `zones_known` is gone (no
   page read it). `ready` and `needs_fix` stay every available one's, so the
   flavor editor's picker still says a site's servers and how many could be
   installed (a named install takes any).
2. **The create form's server-scan line** (`lib/zone-supply.ts`
   `supplyLine`) counts the zones' servers only, then those with no zone in
   one clause: `server-scan: 3 r760-mtl servers at site1 (2 in az1, 1 in
   az2), for herzi to install; 1 more needs a fix; 4 have no zone in
   server-scan, so no zoned InfraEnv draws them`. With none in a zone it
   says `no r760-mtl server in a zone at site1; …`. The zone rows' Available
   servers (free Agents) and dots are unchanged.

Verified by `test_server_supply.py`, `test_node_type_servers_api.py`,
`lib/zone-supply.test.ts` (each zone's, those with no zone, none in a zone)
and the mocked Playwright `logical-nodepools.spec.ts` (the footer).

## Amendment (2026-12-17): an unzoned InfraEnv is one more row of its node type

The platform's naming convention lets an InfraEnv leave out its zone since
workflows 037e7a8 (2026-12-10, orchestrator v0.1.120): `<flavor>-<size>`
(`c300-mtl`) is an **unzoned** InfraEnv, for servers that can't be zoned (a
current kind of server, not a legacy one; the platform's infraenv chart renders
it from a fleet entry with `zoned: false`). Its zone is none and its Agents
carry no `topology.kubernetes.io/zone` label. The workflows' grammar
(`shared/infraenv_names.py`) is
`^(?P<flavor>[a-z][0-9a-z]*)-(?P<size>mtl|kv[1-9][0-9]*)(?:-(?P<zone>az[1-9][0-9]*))?$`,
and create-vm refuses an unzoned KubeVirt InfraEnv (`c300-kv32`) with a 422:
a VM is made on one of its zone's KV clusters. Wingman's two parsers required
the zone, so `c300-mtl` was read as a name off the convention: one NodePool on
it, split by its Agents' zone labels under ADR-0073.

The user's rule (2026-12-17, after reviewing a first version that made it a
node type of its own, never spread: "not good"):

1. **Both parsers take the workflows' grammar exactly** (day1
   `domain/node_types.py` `parse`, the web `lib/node-types.ts`
   `parseInfraEnvName`): an unzoned name parses with zone `None`/`null`
   (`is_unzoned`, `isUnzoned`). `c200-mtl-` and `c200-mtl-az01` stay off it.
2. **On a Customer MCE a node type always has its zone rows**, as before:
   `c200-mtl` is `c200-mtl-az1`, `-az2`, `-az3` (the hub's InfraEnvs, or the
   site's zones without the hub), each with its stepper. A typed `c200-mtl`
   spreads over the zones as before.
3. **Where the MCE also has the unzoned `c200-mtl`** (on its hub, or named by
   its cluster files without the hub), it is **one more row, above the zone
   rows**, with its own stepper: the node type's InfraEnv with zone `None`
   (`node_types.node_types`, `site_zones.repo_node_types`), shown "no zone".
   It is a NodePool on InfraEnv `c200-mtl`, named `c200-mtl[-<suffix>]`
   (ADR-0071 unchanged), with no zone label (`zone_labels.zone_of` gives none),
   and **only when its count is above 0** (the user: "empty nodepool should
   not be created"): `zone_inputs.spread` leaves it out at 0, and so do the
   web's request (`zonedRequest`) and its list of the NodePools Wingman
   writes. The zone rows keep today's rule (a NodePool for every zone, 0
   included) until a separate change applies "no empty NodePools" to every
   row. *(Done 2026-12-18 by ADR-0075: the next amendment, item 2.)* A node type with that row alone is still shown as rows. The same rows
   are in the create form, and Edit cluster's nodepools panel says "no zone"
   for that NodePool; the flavor editor shows no rows, and its "At create"
   line says a NodePool goes on the unzoned InfraEnv when the MCE has it and
   it gets nodes; placement reads each row as a server pool, as before.
4. **Never split, never a KV cluster's pool from Create KV**: ADR-0073 splits
   only a name off the convention (a request that tries says it has no zone);
   Create KV draws from zoned bare-metal InfraEnvs only (`kv_create.pool_zone`).
   An edit of a KV cluster may add a NodePool on an unzoned bare-metal
   InfraEnv, as its own NodePool ("not KVClusters, we will have it", being
   confirmed with the user).
5. **Who may draw from one is in one place** (`domain/unzoned_pools.py`
   `TAKES_UNZONED`, today both tenant and KV clusters): a kind left out of it
   is refused a new NodePool on an unzoned InfraEnv, at create
   (`rendered_file.render_new_file`, with the cluster's kind) and in every edit
   that adds a NodePool (`cluster_file.edit_problems`, with the cluster's kind:
   Edit cluster, a pending merge request's edit).
6. **No cluster draws from an unzoned KubeVirt InfraEnv** (`c300-kv32`):
   Wingman says create-vm's words (`node_types.kubevirt_zone_problem`, the
   web's `kubevirtZoneProblem`), never lists it as a row, and refuses it at
   create, in an edit that adds a NodePool, and in a flavor's preset; the
   create form stops at the node type for a flavor's older preset of one. A
   NodePool the file already has is never checked. Install servers on such an
   InfraEnv is left to the workflow, whose run fails saying its zone label is
   missing (Wingman does not repeat a workflow's checks).
7. **Without the hub, a node type listed only through the unzoned InfraEnv**
   still gets its zone rows from the site's zones; with the hub, the zone rows
   are the hub's zoned InfraEnvs (the hub is the truth, as decided on
   2026-12-02), so a hub with only `c200-mtl` shows the no-zone row alone.

Verified by `test_node_types.py`, `test_site_zones.py`, `test_zone_inputs.py`
(no NodePool for the row at 0), `test_unzoned_pools.py`,
`test_zone_selectors.py`, `test_agent_zones.py`, `test_logical_pools.py`,
`test_kv_create.py`, `test_node_types_api.py` (the row from the repo and the
hub) and `test_logical_nodepools_api.py` (the create writes the row only with
nodes, no zone label; Edit cluster adds one to a KV and a tenant cluster;
`c300-kv32` refused); in the web by `lib/node-types.test.ts`,
`lib/node-type-choices.test.ts`, `lib/zone-form.test.ts` and
`lib/inventory/pool-filter.test.ts`, and the mocked Playwright
`node-types-from-day1.spec.ts` (from the repo and from the hub) and
`flavor-editor.spec.ts`.

## Amendment (2026-12-18): a logical nodepool spans node types, by name, with no empty NodePool (ADR-0075)

ADR-0075 (accepted by the user, 2026-12-17) builds on decisions 7 to 14 in
two stages, both here: (b) no empty NodePool, and Wingman deletes only an
empty one; (c) a logical nodepool spans node types, is recognised by its name,
and comes only from the flavor. The user's picture: `Nodepool primary` with
node types `c200-mtl` (`c200-mtl-az1 − 2 +`, `-az2 − 2 +`, `-az3 − 0 +`) and
`c203-mtl` (`c203-mtl-az1 − 1 +`, ...), one configuration for every NodePool
above.

1. **A logical nodepool is a name, one configuration and one or more node
   types** (extends decision 7). Its name is the flavor nodepool's
   `name_suffix`; every NodePool of it is `<InfraEnv>-<name>` (ADR-0071), on
   whichever node type, with its configuration and its zone's label. A
   create's `zones` may now hold the rows of several node types
   (`c200-mtl-az1`, ..., `c203-mtl-az1`): `zone_inputs` no longer refuses a
   row of another node type, and `node_type` is the first node type, a
   pre-fill (ADR-0075 point 3). No new key in the cluster file.
2. **No empty NodePool** (supersedes decision 9). A row at 0 writes no
   NodePool: `zone_inputs.spread` drops it, and a physical nodepool at 0 too.
   A logical nodepool may be 0 in every row (it writes none); a create where
   every nodepool is at 0 is refused (`nodepools: every nodepool is at 0
   nodes; ... a cluster needs one node at least`, replacing the per-nodepool
   "every zone has 0 replicas"). Raising a row from 0 later is Edit cluster
   adding its NodePool. Since no 0 reaches the template, 3.70.0's guard
   against a template that drops a 0 (`zone_inputs.rendered_problems`,
   `docs/upgrade/3.69-to-3.70.md`) is gone: such a template writes what it is
   given. A sync and a rollout set drifted values only (`sync_effects`), so a
   NodePool scaled to 0 stays. This applies to every row what the 2026-12-17
   amendment (item 3) did for the unzoned InfraEnv's row alone.
3. **Wingman deletes only an empty NodePool** (ADR-0075 point 6). Every
   write of an existing cluster file (`cluster_file.edit_problems`) refuses
   an edit that removes a NodePool (by `entry_key`, so a rename removes one)
   whose old entry has replicas other than 0, a missing key being the
   chart's 1 (`domain/empty_nodepools.py`). Edit cluster offers **Delete
   NodePool** only for a NodePool at 0 in the file with no node on the hub,
   and only with live status, which shows the nodes; the delete is that edit,
   proposed as any other.
4. **Read by name** (extends decision 12; ADR-0075 point 8). Drift, sync,
   import and a rollout read the file by the flavor's names first
   (`logical_pools.by_name`, `flavor_positions` given
   `ClusterSpec.nodepool_names()`): when the names are unique and every entry
   is named `<InfraEnv>[-<name>]` for one of them, a flavor position is every
   NodePool named after it, of any node type, and a position with no
   NodePools (every row at 0) is **not drift** (`value_drift` skips it; by
   position it stays "the cluster has no nodepool[i]"). Any other file (a
   derived or older name, a NodePool of no flavor nodepool, names a flavor
   gives twice) keeps decision 12's reading by node type and suffix. The
   configs and tuning rules keep covering every NodePool.
5. **Logical nodepools come only from the flavor** (ADR-0075 point 1a;
   `domain/flavor_nodepools.py`). A flavor's save needs every nodepool's
   name, unique in it (`specs.rule_problems`). A create takes each named
   nodepool's name from the flavor (another one sent is refused at
   `nodepools[i].name_suffix`) and, from a flavor that names every nodepool,
   no more nodepools than it declares (refused at `nodepools[k]`). Edit
   cluster and the edit of a pending merge request refuse a NodePool added
   to such a flavor's cluster whose name is of no flavor nodepool and of no
   group the file already has (`application/cluster_flavor.py`, the flavor at
   the cluster's version, else its current one).
6. **A flavor saved before names** (one nodepool without `name_suffix`)
   loads with one warning per unnamed nodepool and works as before until a
   save names them: its unnamed nodepool is the logical nodepool with the
   empty name (NodePools `<InfraEnv>`, read by name when that is unique, else
   by position), the create's suffix stays the person's, and neither the
   create nor an edit is held to its nodepools. Naming it changes only the
   NodePools created after: an existing cluster keeps its NodePools, read by
   position, and Edit cluster may still add NodePools to the groups it has.
   The fixtures keep `agent-standard` so; the others now name theirs
   (`agent-baseline` and `agent-dell` gained an `infra` nodepool).
7. **The pages** (the web; decisions 13 and 14 extended): the create form
   lists each logical nodepool by its name with its node types, each with its
   zone rows, and **Add node type**; the flavor editor asks each nodepool's
   **Name**; Edit cluster lists each logical nodepool's node types and rows,
   sets a NodePool's replicas, raises a row from 0 (a new NodePool cloned from
   another NodePool of the logical nodepool, with its own name, InfraEnv,
   replicas and zone label), adds a node type and offers **Delete NodePool**
   as item 3 says; the Node pools card groups NodePools by logical nodepool
   and node type. **Left for later:** a logical nodepool with no NodePool at
   all (0 everywhere since its create) has nothing to clone its configuration
   from, so the panel says to write its first NodePool in the file; filling
   it from the flavor's own configuration is the next step.

Verified by `test_zone_inputs.py` (rows across node types, a row at 0, a
nodepool at 0 everywhere, the cluster's one node), `test_logical_pools.py`
(the name read, a logical nodepool across node types, an empty one not drift,
the fallback), `test_flavor_nodepools.py` (the flavor's names, a create's
names and count, an older flavor, an edit's added NodePool, an empty
NodePool's removal), `test_flavor_logical_nodepools_api.py` (a flavor without
names refused; a create across node types with a nodepool at 0 everywhere, in
sync, a lock held on both node types; a create's refusals; an edit and a
review edit that add a NodePool; a removal refused until 0; a sync that keeps
a NodePool at 0), and the updated `test_logical_nodepools_api.py`,
`test_zone_selectors.py`, `test_zone_label_split_api.py`; in the web by the
vitest and mocked Playwright specs the web commits name.
