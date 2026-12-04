# ADR-0073: A node type off the naming convention is split by its Agents' zone labels, one NodePool per zone on the same InfraEnv

Date: 2026-12-02
Status: Accepted, behind `DAY1_ZONE_LABEL_SPLIT` (off by default); not to be turned on since the team keeps an InfraEnv per zone (2026-12-04 amendment)

## Context

The user (2026-12-02): "for each node type — which is InfraEnv for me — and
then inside it there are Agents with label by zone
(`topology.kubernetes.io/zone`)", and the create form must show, for the
node type picked, one replicas row per zone: `<node-type>-az1`, `-az2`,
`-az3`.

What there was (3.73.0):

- **ADR-0072 splits a node type by its InfraEnvs' names.** Under the naming
  convention an InfraEnv is `<flavor>-<size>-<zone>` (`c200-mtl-az1`), one per
  node type and zone, so a node type's zones are InfraEnvs and each zone's
  NodePool is `infraEnvName: <that InfraEnv>`. The user's InfraEnvs are one
  per hardware type, with no zone in the name (`hp-gen11-site1-64c`,
  `dell-r660-site1-128c-1024gb-5tb`): each is a node type of its own in one
  unnamed zone, one NodePool, no zone rows (their screenshot).
- **Agents carry the zone.** An Agent gets `topology.kubernetes.io/zone` from
  its InfraEnv's `spec.agentLabels` or on its own; the hub adapter already
  lists an InfraEnv's Agents (`HubApi.infra_env_agents`, placement's).
- **The NodePool's selector is the chart's.** hostedclusters-setup renders
  `agentLabelSelector.matchLabels` with the InfraEnv's label alone, and with
  patch 0002 one `DoesNotExist` per `excludeAgentLabels` key (ADR-0065).
- **herzi accepts only the InfraEnv label.** herzi (`main` `0ef4d2a`, and
  `feat/retire-used-servers` `f6517c5`, `internal/pipeline/attribute.go`)
  takes a NodePool's demand only when its `matchLabels` are exactly the
  InfraEnv's label (the branch also allows its own `redbull.io/claimed`
  `DoesNotExist`); anything else is a problem of that InfraEnv's pool,
  `<namespace>/<NodePool>: selector must be only the InfraEnv label`, and a
  pool with a problem is blocked (`validate.go`: `Blocked = len(Reasons) > 0`;
  its log: "A NodePool selector must be only the InfraEnv label; ordering is
  blocked"). herzi then orders no server for that InfraEnv, for any cluster,
  and counts none of its NodePools' demand.

Asked how each zone's NodePool should take only its zone's Agents from such an
InfraEnv, the user chose **the same InfraEnv and a zone label in the
NodePool's Agent selector**. Then, on scope: "you can assume live will be
always up": the split is built with live status only.

## Decision

1. **`DAY1_ZONE_LABEL_SPLIT`, off by default** (chart
   `day1.zoneLabelSplit.enabled: false`, in `values.schema.json`; the air-gap
   gets it off). Off, nothing changes: an InfraEnv off the convention is one
   NodePool exactly as in 3.73.0, and a request that splits one is refused.
   It travels in `WorkflowKeys.zone_label_split` with the other settings a
   create reads.
2. **With live status only.** With the setting on and the MCE's hub read, a
   node type that is one InfraEnv off the convention has as zones the
   `topology.kubernetes.io/zone` values its Agents carry, and its
   agentLabels' zone when it sets one (`domain/agent_zones.py`, from
   `infra_env_agents` through the live read's short cache). Each zone says how
   many of its Agents carry it, `{total, free, bound}` (free: the Agent
   provider would take it, `node_pools.why_not_free`; bound: a Machine holds
   it), and the node type says how many carry no usable zone
   (`unzoned_agents`). A zone value that cannot end a NodePool's name
   (lowercase letters, digits and `-`, at most 63) names no zone. No Agent
   with a zone: one NodePool on the whole InfraEnv, as off. Without the hub
   (live status off, or the hub unreadable) nothing is split: no repo knows
   which Agent carries which zone, so the day1 repo's fallback (ADR-0072's
   2026-12-02 amendment, unchanged) keeps such an InfraEnv one NodePool, and
   `GET /mces/{mce}/zones` says the split is on (`zone_label_split`) for the
   form to say why.
3. **The two splits coexist by the name.** A node type is split one way only,
   decided by its InfraEnvs' names: a convention name (`c200-mtl-az1`) is
   ADR-0072's, each zone its own InfraEnv, never split by label (its name
   names its zone; a request that tries is refused); a name off the
   convention is this ADR's, every zone on that one InfraEnv. Both are a
   logical nodepool on the form (a node type, one config, replicas per
   zone), and the picker lists both side by side.
4. **The request** (`zone_inputs`, `zone_selectors`): a logical nodepool's
   zones give their `zone`: `zones: [{infra_env: hp-gen11-site1-64c, zone:
   az1, replicas: 2}, ...]`. Day1 checks that the setting is on, every zone
   gives one, they share one InfraEnv off the convention, each zone is a name
   part and given once; and ADR-0072's rules as before (whole replicas, 0
   allowed, one at least in all, a flavor's locked replicas and ratio in every
   zone).
5. **Each zone's physical NodePool**: `infraEnvName` the InfraEnv (the
   selector key unchanged), `name: <InfraEnv>-<zone>[-<suffix>]` (ADR-0071's
   amendment), `matchAgentLabels: {topology.kubernetes.io/zone: <zone>}`,
   `nodeLabels.topology.kubernetes.io/zone: <zone>` (as ADR-0072's 2026-11-28
   amendment does for a convention InfraEnv; the convention and the upgrade
   workflow read the zone there), the logical nodepool's one config and its
   zone's replicas:

   ```yaml
   - infraEnvName: hp-gen11-site1-64c
     name: hp-gen11-site1-64c-az1
     replicas: 2
     labels:
       allowDeletion: false
     matchAgentLabels: {"topology.kubernetes.io/zone": "az1"}
     configs:
       - name: worker-kubeletconfig-reserved
     nodeLabels: {"topology.kubernetes.io/zone": "az1"}
   ```

   The key is `matchAgentLabels` (template input
   `nodepools[].match_agent_labels`), a map of Agent labels the NodePool also
   requires, named to pair with `excludeAgentLabels` (ADR-0065): one keeps
   Agents out, the other selects among them. Wingman writes only the zone key.
   It is Wingman's: the form schema never offers it, and a request or a
   flavor that gives it is refused.
6. **The chart and the template.** hostedclusters-setup patch 0003
   (`docs/upgrade/patches/hostedclusters-setup/`, on 0001 and 0002) renders
   `matchAgentLabels` into `agentLabelSelector.matchLabels` after the
   InfraEnv's label; without the key every file renders byte for byte as
   before. The reference specs template writes `matchAgentLabels` from the
   input only when it is set. A create whose rendered file lacks the zone it
   asked for is refused, naming `docs/upgrade/3.73-to-3.74.md`
   (`zone_selectors.rendered_problems`), as for replicas (3.70) and the zone
   label (3.71).
7. **Grouping, drift, sync, import** (`logical_pools`): an entry on an
   InfraEnv off the convention has a zone of its own, its `matchAgentLabels`'
   zone, else its `nodeLabels`' zone, and when its name is
   `<InfraEnv>-<zone>[-<suffix>]` its suffix is what follows the zone. So one
   InfraEnv's zones with one suffix are one logical nodepool, one flavor
   position: a lock holds on each zone's NodePool, the zone label is never a
   flavor's drift, and a sync sets the zones alike. Such entries never group
   with a NodePool of the same InfraEnv without a zone (it takes Agents of
   every zone). A sync and an import add no NodePool, and nothing relabels an
   existing one (ADR-0072's 2026-11-28 rule) or changes its selector.
8. **Edits** (`zone_selectors.edit_problems`, through
   `cluster_file.edit_problems`): an existing NodePool's `matchAgentLabels`
   never change (another selector moves it to other Agents, and replaces every
   node of a Replace NodePool); a NodePool an edit adds with a zone selector is
   named `<InfraEnv>-<zone>[-<suffix>]` and labels its Nodes with that zone
   (`zone_labels.edit_problems` reads the selector's zone).
9. **The create form** says which: with the split on and the hub read, a
   split node type shows one replicas row per zone with its NodePool's name
   and how many Agents carry the zone (free, bound), a warning on a zone no
   free Agent carries (its NodePool waits for one), and how many Agents
   carry no zone; off, or without the hub, such a node type is one NodePool,
   and the line under the picker says why (the setting is off; live status is
   off or the MCE could not be read; none of its Agents carries a zone).
10. **herzi first.** Until herzi accepts `topology.kubernetes.io/zone` beside
    the InfraEnv label, one split NodePool blocks herzi's ordering for its
    whole InfraEnv. The setting is turned on only where herzi does not refill
    the pools (or once it accepts the label): the upgrade guide's operator
    step, the setting's docs and the chart's README say so, and the create
    form's note says it to the admin.

### Left for later

- **Placement per zone**: placement counts the InfraEnv's free Agents as one
  pool, whatever their zone (its need sums the zones' replicas); a zone short
  of Agents shows on the form's row, not in placement.
- **herzi accepting the zone label**, and Inventory Management showing an
  InfraEnv herzi blocks for it: herzi's verdict is not on the InfraEnv, so
  Wingman would read it from the cluster files (as it lists the NodePools
  without the excluded label); not built.
- **A zone an InfraEnv's Agents gain later** gets no NodePool: as ADR-0072's
  "a zone the MCE gains later".

## Alternatives rejected

- **An InfraEnv per zone** (the convention): the user's InfraEnvs exist and
  hold the servers; the user chose the label.
- **Zones without the hub** (`DAY1_DEFAULT_ZONES`, as 3.73 infers convention
  zones): a NodePool on a zone no Agent carries waits forever, and nothing
  without the hub can tell; the user: live is always up.
- **A `matchExpressions` `In` on the zone**: one value needs no expression,
  and `matchLabels` is the shape herzi would accept beside the InfraEnv's.
- **A name without the zone**, the person's suffix alone: the zones' names
  would clash; the zone is always in it.
- **Selecting the zone by `nodeLabels`**: they label the Nodes a NodePool
  makes, not the Agents it takes.
- **A generic `matchAgentLabels` a person or a flavor sets**: an Agent
  selector the platform's tools must understand is Wingman's to write.

## Consequences

- Before the setting is on: the chart patch 0003, the template lines, Agents
  that carry the zone label, and a herzi that accepts it, or no herzi
  refilling those pools (`docs/upgrade/3.73-to-3.74.md`).
- A split cluster's file has `matchAgentLabels` on each zone's NodePool; a
  chart without patch 0003 ignores the key and each zone's NodePool takes
  Agents of every zone, which the create guard prevents for new files.
- `GET /mces/{mce}/node-types` gains `zone_label`, `unzoned_agents` and each
  zone's `agents`; `GET /mces/{mce}/zones` gains `zone_label_split`
  (`docs/notes/2026-11-07-day1-api-changes.md`).
- The dev fleet (`DAY1_FAKE_FLEET`) carries no zone-labelled Agent: the
  mocked Playwright spec shows the form.

## Verification

- `apps/day1-service/tests/unit/domain/test_agent_zones.py`: zones from the
  Agents, counted free and bound, the agentLabels' zone, an unusable zone, no
  zone at all, a convention InfraEnv never split.
- `apps/day1-service/tests/unit/domain/test_zone_selectors.py`: the spread
  (selector, zone label, names), the setting, one InfraEnv off the
  convention, a zone once and a name part, the request's own selector, the
  names' length and a clash, the rendered-file guard, a flavor, the schema,
  an edit (an existing selector kept, a new NodePool's name and zone label),
  the grouping and drift with no false drift.
- `apps/day1-service/tests/api/test_zone_label_split_api.py`: the hub's
  zones and counts with the setting, as before without it or without the
  hub, a create written per zone and in sync, a refused split with the
  setting off, a stale template refused.
- `apps/day1-service/tests/unit/test_settings.py` and
  `tests/repo/test_chart_env_contract.py`: the setting and the chart value.
- `tests/repo/test_hostedclusters_setup_patches.py`
  (with `WINGMAN_TEST_CHART_DIR`): every fixture cluster file renders byte
  for byte as before with patches 0001 to 0003, and a split file renders
  its selector.
- `apps/day1-service/tests/unit/infrastructure/fakes/test_mce.py`: the dev
  fleet's `hp-gen11-site1-64c` on `ocp4-prod-mce-site1-a` has Agents in az1
  to az3 (some bound) and one without a zone, so the fake stack shows the
  split end to end.
- In the web: `lib/zone-label-split.test.ts` (the keys and names
  `<InfraEnv>-<zone>`, the request's zones, placement's needs, a clash, the
  zone label, the dropdown's words, the file read back as logical nodepools)
  and the mocked Playwright `zone-label-split.spec.ts` (the setting on: a
  split node type's az1 to az3 rows with their NodePools and Agents, a zone
  short of free Agents, the request's zones and the review's selectors; off:
  one NodePool as before; on without the hub or with no Agent labelled: one
  NodePool and why).

## Amendment (2026-12-03): the split's zone rows, spares and dots

ADR-0072's 2026-12-03 amendment redesigns the create form's zone rows for
both splits. For a node type split by its Agents' zone labels:

1. **Decision 9's rows are the shared ones**: each zone's nodes (a
   stepper), its spares (the free Agents carrying the zone, its `agents.free`,
   now also `spares` on `GET /mces/{mce}/node-types`) and a dot. The
   NodePool's name, its InfraEnv, its selector and the zone's Agent counts
   (free, bound) move behind **The NodePools Wingman writes**, with the
   Agents that carry no zone; decision 9's warning on a zone short of free
   Agents is the dot.
2. **The dot is the free Agents alone.** herzi orders no server for an
   InfraEnv a NodePool selects by zone (decision 10), and server-scan's
   server names carry no node type off the naming convention, so a split
   zone's free Agents are all it gets: amber when they cover the zone's
   nodes (they are the repair buffer the user keeps), red when they do not
   (its NodePool waits for Agents), green only for a zone with no node asked.
   The footer says the zones are filled from the InfraEnv's free Agents only.
3. **herzi's caveat is one short line**, shown only for this split: herzi
   orders no server for the InfraEnv while a NodePool selects one of its
   zones.

Verified by `lib/zone-supply.test.ts` (a split InfraEnv's dots) and the
mocked Playwright `zone-label-split.spec.ts` (the rows, spares, dots and
their reasons, the herzi line, the NodePools and Agents behind the
disclosure, the request and the file unchanged).

## Amendment (2026-12-04): the team keeps an InfraEnv per zone; the split stays off

The user (2026-12-04): "now each zone will have its own InfraEnv as before".
That is the naming convention (`<flavor>-<mtl|kv<cpu>>-az<N>`, one InfraEnv
per node type and zone, the architecture's AD21), which ADR-0072 built and
which is Wingman's default path: this ADR's alternative "an InfraEnv per zone"
is the team's choice after all.

- **Nothing changes for a convention InfraEnv**: a node type's zones are its
  InfraEnvs (`r760-mtl-az1`, `-az2`, `-az3`), one NodePool each on its own
  InfraEnv, `name: <InfraEnv>[-<suffix>]`, the zone nodeLabel, and a selector
  of the InfraEnv label alone, plus the claimed exclusion where the deployment
  sets it (ADR-0065's 2026-12-04 amendment): exactly what herzi accepts, so
  herzi refills every zone's pool. This ADR never split a convention
  InfraEnv.
- **The split stays off** (`DAY1_ZONE_LABEL_SPLIT=false`, the default), and
  chart patch 0003 and the template's `match_agent_labels` lines are not
  needed. Its code is kept, off, while the team's choice settles; removing it
  is one change (`domain/agent_zones.py`'s split, `domain/zone_selectors.py`,
  the web's `lib/zone-label-split.ts` and `zone-split-note.tsx`, the setting
  and the patch), with the user's word.
- **An InfraEnv named per hardware type** (`hp-gen11-site1-64c`, from before
  the convention) stays one NodePool in one zone, as with the setting off.
- **Placement** no longer asks for free Agents (ADR-0050's 2026-12-04
  amendment), which every per-zone InfraEnv with only herzi's few spares
  failed.

