# ADR-0065: Every NodePool excludes the Agent labels the deployment names, written into each cluster file

Date: 2026-11-19
Status: Accepted; amended 2026-11-23 (the chart change is patch 0002 and renders `matchLabels` plus a `DoesNotExist` per key, without the InfraEnvs' `In`); amended 2026-11-23 (herzi's label is `redbull.io/ever-installed`); amended 2026-11-23 (3.55.0: Wingman's side of herzi's plan, the value and when to set it); amended 2026-12-04 (herzi's label is `redbull.io/claimed`); amended 2026-12-17 (herzi v2.0.1 is the release to name, and it takes one key)

## Context

herzi keeps each MCE's inventory of free servers, and it also collects used
Agents. An uninstall or a scale-down does not return a used Agent to the
inventory cleanly, so herzi labels every Agent installed in a cluster ("used,
delete when free"), and deletes a free Agent that carries the label. Between
the moment such an Agent is freed and the moment herzi deletes it, a
NodePool that needs a node may bind it again: a used server, about to be
deleted under the new node. It has nothing to do with ranking InfraEnvs or
with kinds of servers.

The user (2026-11-19): "Excluded Agent labels: this should be a default for
all of the nodepools, but selected by an environment variable of Wingman /
inside the j2 / maybe inside hostedclusters-setup."

What the NodePool needs is `{key: <label>, operator: DoesNotExist}` in its
`agentLabelSelector.matchExpressions`. The hostedclusters-setup change the
chart's owner approved (patch 0003 in `docs/upgrade/patches/hostedclusters-setup/`,
on the public port; the air-gapped chart gets the same change from a
separate package) renders it from a nodepool entry's `excludeAgentLabels`:
the selector keeps `matchLabels` when the nodepool draws from one InfraEnv
and gains `matchExpressions`, the InfraEnvs' `In` requirement
(`[infraEnvName, ...additionalInfraEnvNames]`, ADR-0064) then one
`DoesNotExist` per key. It has no chart-wide list. The label's name is not
final: herzi's design names it (`redbull.io/claimed` was proposed; the
user chose `redbull.io/ever-installed`, the second 2026-11-23 amendment).

What Kubernetes does with it: on an `InPlace` NodePool, the chart's default,
a changed selector touches no running node; it is read only when a new
Machine claims an Agent. On a `Replace` NodePool the same change replaces
every node (as in ADR-0064).

## Decision

1. **`DAY1_EXCLUDED_AGENT_LABELS`**: comma-separated Agent label keys, empty
   by default and shipped empty, the air-gap included (the chart's
   `day1.excludedAgentLabels: []`, in `values.schema.json`). Each is a Kubernetes label key (`[prefix/]name`),
   at most 16; day1 refuses to start otherwise (ADR-0009). Empty, nothing
   changes anywhere. A generic list, not one name: herzi names the label.
2. **It is the deployment's default, not a per-cluster choice.** Day1 sets
   the template input `excluded_agent_labels` itself on every create, after
   the request and the flavor (`rendered_file.with_agent_labels`): the form
   schema leaves it out, it is not lockable, and a request or a flavor that
   gives it is refused. A KubeVirt cluster takes no Agents and gets `[]`
   (Wingman's rule; the chart does not check). The
   create preview shows the rendered file, the key included.
3. **The shared template writes it on every nodepool entry**, only when the
   list is not empty:

   ```jinja
   {% if excluded_agent_labels | default([]) %}
       excludeAgentLabels: {{ excluded_agent_labels | tojson }}
   {% endif %}
   ```

4. **The stale-template guard** (ADR-0063, ADR-0064): a create whose rendered
   file does not hold the list on every nodepool, or holds one when the
   setting is empty, is refused (`rendered_file`), naming the upgrade guide.
   With the setting on and an older template, every create is refused: no
   cluster is created whose NodePools would bind used Agents.
5. **An existing cluster takes it through its own merge request, never all
   at once.**
   - `GET /api/day1/clusters/{name}/excluded-agent-labels` (anyone signed in)
     lists each nodepool by its NodePool's name, as the MCE shows it (the
     entry's `name`, else `<clusterName>-<infraEnvName>`), what it excludes
     now, and whether the merge request changes it, with why; `POST` (admin,
     `{last_commit_id}` from the read)
     opens that one merge request (201): the deployment's keys on each
     nodepool that lacks exactly them, in the file's text, every other line
     byte for byte (ADR-0037), through the cluster's modify. Nothing to
     change is a 422 with the reasons. Empty setting: both answer 501.
   - One at a time, as a sync's and a create's: while an open Wingman merge
     request that modifies the cluster already has the keys wherever the
     plan would write them (its branch's file plans no change, whoever wrote
     them there), the plan names it (`open_merge_request`) and the `POST`
     answers 409 `ALREADY_EXISTS` naming it, opening nothing. The plan's
     `change` still says what `main` lacks.
   - A person's edit may add or change a nodepool's list (each a label key).
   - A flavor's sync and rollout write only locked values: they keep the key
     byte for byte and never add it.
6. **A Replace NodePool keeps its list.** An edit that changes the list of a
   NodePool that already exists and is `upgradeType: Replace` (before or
   after) is refused: every node would be replaced. The per-cluster merge
   request leaves such a NodePool out (skips it) and says why, in the plan
   and in its own text, which lists each NodePool it leaves out ("upgradeType
   Replace: the change would replace every node"). A new NodePool
   may be Replace with the list: nothing runs yet. Whatever the setting. So
   Wingman never adds `excludeAgentLabels` to a running Replace NodePool, and,
   by ADR-0064's rule 6, never changes its `additionalInfraEnvNames` either:
   nothing in Wingman adds them by itself.
7. **Where the list lives, and why there.** Wingman's setting → the template
   input → each cluster file's nodepools → the chart. Written into each file,
   a change reaches a cluster only through that cluster's own merge request,
   reviewed and merged on its own: a small blast radius (one MR per cluster),
   and each NodePool's selector is what its file says. The alternative, a
   chart-wide list in the values layers (`sites/configValues.yaml`, a site's
   or an MCE's `values.yaml`), would change the selector of every Agent
   NodePool below that layer at its next sync, Replace NodePools included,
   with no per-cluster review; the approved chart change reads the key per
   nodepool only.
8. **herzi must accept it first.** herzi's current `main` treats a NodePool
   with `matchLabels` plus any `matchExpressions` as a problem of its
   InfraEnv's pool, and orders no servers for that InfraEnv for any cluster.
   The setting is turned on only with the herzi release that labels used
   Agents and accepts the exclusion.

## Alternatives rejected

- **A chart-wide list**: every cluster at once, Replace NodePools included,
  with no per-cluster review. The approved chart change has none.
- **A flavor input**: the exclusion is the platform's rule for herzi's
  collector, not a flavor's choice; a flavor that left it out would create
  clusters that bind used Agents.
- **Adding the key in every sync and rollout merge request**: a flavor's
  merge request would carry a selector change it is not about, and a
  Replace NodePool would roll with it.
- **One fixed label name**: herzi's design names it; a list of keys needs no
  Wingman release when it does.

## Consequences

- Before the setting is set: chart patch 0002 (0003 before the 2026-11-23
  amendment), the specs project's template
  block above, and a herzi that accepts the exclusion
  (`docs/upgrade/3.48-to-3.49.md`, its excluded Agent labels section).
- Placement and Inventory Management count free Agents as before: a freed
  used Agent counts as free until herzi deletes it. The Nodes tab already
  applies a NodePool's live selector with Kubernetes' rules, `DoesNotExist`
  included (ADR-0038).
- `WorkflowKeys` carries the keys (`Day1Settings.workflow_keys()`), so the
  create, the edit rules and the merge request read one value.
- New problem texts only; no new problem code, metric or Secret.

## Verification

- `apps/day1-service/tests/unit/domain/test_excluded_agent_labels.py`: the
  keys, the setting, a create's input (KubeVirt none, another list or a
  flavor's refused), the rendered check, the edit rules (a Replace NodePool,
  a new one, the keys), the plan, the merge request's text.
- `apps/day1-service/tests/api/test_excluded_agent_labels_api.py`: a create
  with and without the setting, the schema, a request and a flavor that set
  the input, a stale template, 501 when empty, the plan and the per-cluster
  merge request (every other line kept, 403 for a viewer, NodePools by
  name), a second one refused while the first is open (another open edit
  carries nothing), a Replace NodePool left out, in the plan and the merge
  request's text, and its edit refused.
- `apps/day1-service/tests/unit/test_settings.py` (the setting refused when
  not label keys) and `tests/repo/test_chart_env_contract.py` (the chart
  value joined with commas, refused by the schema when not label keys).

## Amendment (2026-11-23): the selector without the InfraEnvs' `In`

ADR-0064 is parked: no NodePool draws from several InfraEnvs for now, and
the chart change for `additionalInfraEnvNames` is dropped. The exclusion is
now patch 0002 in `docs/upgrade/patches/hostedclusters-setup/`, made on the
annotations patch alone. With `excludeAgentLabels` the selector keeps its
`matchLabels` and gains one `DoesNotExist` per key, with no `In`
requirement:

```yaml
agentLabelSelector:
  matchLabels:
    infraenvs.agent-install.openshift.io: <infraEnvName>
  matchExpressions:
    - key: <label>
      operator: DoesNotExist
```

It selects the same Agents as the shape above, whose `In [infraEnvName]`
added nothing to the label. Nothing in Wingman changes: it writes the key,
not the selector, and the Nodes tab applies the live selector with
Kubernetes' rules (ADR-0038). herzi's rule 8 is unchanged.

## Amendment (2026-11-23): herzi's label is `redbull.io/ever-installed`

The user decided (2026-11-23) that herzi marks a used Agent with
`redbull.io/ever-installed`. The platform's naming convention (2026-11-22,
§5) names the mark `redbull.io/claimed`; Wingman follows the user's
decision, on purpose, and the PR that follows the convention (3.54.0) says
so.

- **Nothing in Wingman changes.** `DAY1_EXCLUDED_AGENT_LABELS`
  (`day1.excludedAgentLabels`) stays a generic list of keys with **no
  default**: it ships empty, the air-gap gets it empty, and it is set to
  `redbull.io/ever-installed` only once herzi ships the label.
- **Docs** name it where they named the proposal:
  `docs/upgrade/3.48-to-3.49.md` step 9 and
  `docs/ecosystem/notes/hosted-clusters.md`.

## Amendment (2026-11-23, 3.55.0): Wingman's side of herzi's plan; the value and when to set it

The user asked Wingman to follow what herzi has built and planned,
branches included (2026-11-23). Read then: herzi's `main` (`0ef4d2a`,
v1.2.1, nothing new since 2026-11-07) is add-only, labels nothing and
blocks the pool of any NodePool with a `matchExpressions`; draft PR #1
(`docs/multi-infraenv-tiering`, `7aec276`) proposes `redbull.io/claimed`;
the branch `docs/retire-used-servers-plan` (`578edf1`, no PR, its owner's
decisions D1 to D7 marked approved) is the plan the user's label comes
from. That plan: herzi labels an Agent `redbull.io/ever-installed: "true"`
on bind (D6); a labelled free Agent is *retiring*, never supply, and herzi
starts `remove-server-from-mce` for it, in dry run first (D7); a NodePool may
carry the InfraEnv's own `matchLabels` plus exactly that one `DoesNotExist`
(anything else stays a pool problem, its §4.2); a removal waits while any
Agent NodePool whose selector matches the Agent lacks the expression (its
rule 6) and while its pool is paused (rule 7); rollout is herzi first, then
the NodePools, one non-production NodePool first (its §10).

- **The keys that mark a used Agent come from one place,**
  `WorkflowKeys.used_agent_labels` (`domain/used_agents.py`): this
  setting's keys when it is set, else herzi's label. Placement counts a free
  Agent carrying one as no free server (ADR-0050's 2026-11-23 amendment)
  and Inventory Management shows it apart, never as available (ADR-0057's
  3.55.0 amendment). This replaces the Consequences' "Placement and
  Inventory Management count free Agents as before": with the setting
  empty no NodePool excludes the label, but an Agent herzi is about to
  remove is no capacity, and until herzi labels, none carries it.
- **The documented value is `["redbull.io/ever-installed"]`, that one key.**
  The setting stays a generic list, validated as before, but herzi's plan
  accepts only that expression: any other key, or a second one, is again a
  pool problem in herzi. The chart's values, its README, README and
  `settings.py` say so.
- **Still shipped empty**, the air-gap included: herzi's `main` would block
  the pool of every NodePool the value reaches. The checks that say when
  to set it, per MCE (herzi's `agents` RBAC with `patch`, Agents labelled,
  `dryRunRemove` in its ConfigMap; the chart patch; the template; one key),
  are `docs/upgrade/3.54-to-3.55.md` step 6.
- **The rollout of decision 5, made visible.** Inventory Management lists,
  per MCE, the agent nodepools of its cluster files that lack the key
  (`domain/used_agents.unguarded`), once herzi has used Agents there or the
  setting is set; the list empties as each cluster's merge request merges.
  A `Replace` NodePool stays on it, marked: decision 6 never gives it the
  key, so herzi holds its InfraEnv's used Agents until a person changes it
  to `InPlace`.

Rejected: a default of `redbull.io/ever-installed` (herzi's `main` blocks
the pool); refusing a key other than herzi's at start-up (the list stays
generic, as decision 1 says, should herzi's label change); a button on
Inventory Management that opens each cluster's merge request (the
per-cluster merge request is the cluster's; its API stays as decision 5
says, and the list links each cluster's page).

Verification: as ADR-0050's and ADR-0057's amendments name
(`apps/day1-service/tests/unit/domain/test_used_agents.py`,
`tests/api/test_used_agents_api.py`, `apps/web/e2e/tests/inventory-used.spec.ts`).

## Cross-reference (2026-12-02): `matchAgentLabels`, the pair of `excludeAgentLabels` (ADR-0073)

ADR-0073 adds a second per-nodepool Agent selector key, `matchAgentLabels`
(template input `match_agent_labels`, hostedclusters-setup patch 0003, made
on this ADR's patch 0002): labels the NodePool's Agents must carry, beside the
InfraEnv's, where `excludeAgentLabels` names labels they must not. Wingman
writes it only for a zone's NodePool on a shared InfraEnv (its
`topology.kubernetes.io/zone`), behind `DAY1_ZONE_LABEL_SPLIT`, off by
default. Both render into the same `agentLabelSelector`:

```yaml
agentLabelSelector:
  matchLabels:
    infraenvs.agent-install.openshift.io: hp-gen11-site1-64c
    topology.kubernetes.io/zone: az1
  matchExpressions:
    - key: redbull.io/ever-installed
      operator: DoesNotExist
```

Rule 8 holds for it too, more strictly: herzi's `main` and
`feat/retire-used-servers` accept no `matchLabels` key but the InfraEnv's,
so a zone selector blocks herzi's ordering for the whole InfraEnv until herzi
accepts it (`docs/upgrade/3.73-to-3.74.md`).

## Amendment (2026-12-04): herzi's label is `redbull.io/claimed`, which herzi's `main` ships

herzi renamed its used-Agent label to the naming convention's
`redbull.io/claimed` (2026-11-26, branch `feat/retire-used-servers`) and
shipped it: herzi `main` since `668a1ee` (2026-12-03) labels every Agent
bound to a tenant cluster `redbull.io/claimed: "true"` (`internal/kube`
`LabelClaimed`), retires it once free, and accepts a NodePool whose selector
is "only the InfraEnv label, optionally with the claimed exclusion"
(`internal/pipeline/attribute.go`). The user (2026-12-04): every NodePool a
create makes must already exclude Agents labelled claimed.

1. **Wingman's herzi label is `redbull.io/claimed`** (`used_agents.HERZI_LABEL`):
   with `DAY1_EXCLUDED_AGENT_LABELS` empty, placement's spares and Inventory
   Management read it as used; `redbull.io/ever-installed` never shipped in
   herzi and is no longer read.
2. **The value to set is `["redbull.io/claimed"]`** (`day1.excludedAgentLabels`).
   With one InfraEnv per zone (ADR-0072, ADR-0073's 2026-12-04 amendment)
   each zone's NodePool then renders, through chart patch 0002, as exactly
   what herzi accepts:

   ```yaml
   agentLabelSelector:
     matchLabels:
       infraenvs.agent-install.openshift.io: r760-mtl-az1
     matchExpressions:
     - key: redbull.io/claimed
       operator: DoesNotExist
   ```

   (rendered 2026-12-04 from a create's preview through hostedclusters-setup
   `1820ce0` with patches 0001 to 0003.)
3. **It stays a deployment's setting, empty by default**: a create is refused
   while the specs template does not write `excluded_agent_labels`
   (`rendered_problems`), so a default would stop every create where the
   template lacks the lines. Each deployment sets it with the chart patch and
   the template lines (`docs/upgrade/3.75.0-to-3.75.1.md`).

Verification: `test_used_agents.py` (`used_labels(())` is herzi's
`redbull.io/claimed`), `test_used_agents_api.py`, the web's
`lib/inventory/used.test.ts` and `herzi.test.ts`, and
`tests/repo/test_hostedclusters_setup_patches.py` (the zone NodePool's
`DoesNotExist` on `redbull.io/claimed`).

## Amendment (2026-12-17): herzi v2.0.1 is the release to name, and it takes one key

The 2026-12-04 amendment, the chart's values and README, README and
`docs/upgrade/3.75.0-to-3.75.1.md` said to set the value where "herzi
`668a1ee` or later" runs. No image was ever built from that commit. herzi
**v2.0.1** is the release that labels `redbull.io/claimed`, accepts a
NodePool selector that is "only the InfraEnv label, optionally with the
claimed exclusion" (`internal/pipeline/attribute.go`), and sends
`remove-server-from-mce` the `server_names` the workflows orchestrator takes
since v0.1.110. Every environment runs it (the user, 2026-12-17).

- **The docs name v2.0.1** where they named `668a1ee`: `values.yaml`, the
  chart README, README (the feature row and the settings block),
  `settings.py`, `domain/used_agents.py` and the 3.75.0-to-3.75.1 guide
  (steps 1, 2, 3.2 and 6), which the air-gap follows, with a note that it
  named a commit before. The quoted refusal of a zone selector
  (`DAY1_ZONE_LABEL_SPLIT`) is herzi v2.0.1's text.
- **One key, said where the setting is.** herzi v2.0.1 accepts exactly the
  claimed `DoesNotExist` next to the InfraEnv label; any other key, or a
  second one, makes the NodePool a problem of its InfraEnv's pool, which
  herzi then does not grow (`attribute.go` `onlyExclusion`). The setting
  stays generic (decision 1, up to 16 label keys of any name; nothing new
  is refused), and its docs say this rule: the `values.yaml` comment, the
  schema's first `description` for the key, the chart README's row,
  README's feature row and settings block, `settings.py` and
  `domain/excluded_agent_labels.py`.
- Nothing in what Wingman writes or reads changes.
