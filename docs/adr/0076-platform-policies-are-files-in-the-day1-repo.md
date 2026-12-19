# ADR-0076: Platform policies are files in the day1 repo: limits that block growth, and machine-config swaps a cluster takes with a change that rolls its nodes

Date: 2026-12-18
Status: Accepted (the user, 2026-12-18, after the live demo: "looks good to me, we can start merging"); amended by ADR-0079 (a change freeze is a third kind of policy)

## Context

The platform has rules no single flavor owns, and today nothing in Wingman
knows them (the user, 2026-12-18):

- **Limits.** A hosted cluster has at most 40 nodes; an MCE holds at most
  240 servers (BareMetalHosts). Some clusters and MCEs are already over.
- **Replacements.** A machine config is deprecated for another:
  `workers-chrony-configuration` gives way to `worker-ntp-configuration`.
  New clusters should get the new one at once; existing clusters should take
  it with a change that already rolls their nodes, never with an unrelated
  one, since a machine-config change reboots or replaces every node of the
  NodePool.

## Decision

**1. A policy is a file in the day1 repo, `policies/<name>.yaml`**, one per
policy, beside `mc-files/` and `tuning/`, changed only by merge request and
approved by another admin, as a flavor's merge request is. Two kinds:

```yaml
apiVersion: wingman.io/v1
kind: Policy
metadata:
  name: max-nodes-per-cluster
  description: A hosted cluster has at most 40 nodes.
spec:
  limit:
    measure: cluster-nodes      # every NodePool's replicas, summed
    max: 40
```

```yaml
apiVersion: wingman.io/v1
kind: Policy
metadata:
  name: chrony-to-ntp
  description: worker-ntp-configuration replaces workers-chrony-configuration.
spec:
  replace:
    machineConfig:
      from: workers-chrony-configuration
      to: worker-ntp-configuration
    deadline: 2027-03-31        # optional
```

A replacement may also name the cluster's own network config (ADR-0027),
whose file name carries the cluster and its hardware type
(`nm-conf-<clusterName>-<hw>`), so it is said in hardware types, not names
(the user's example, 2026-12-18: every nodepool on the generic template):

```yaml
spec:
  replace:
    networkConfig:
      fromHardware: [dell, dell-data, cisco]
      toHardware: generic
    deadline: 2027-06-30
```

The measures are a fixed list in Wingman: `cluster-nodes` (a cluster file's
replicas, summed) and `mce-servers` (the servers server-scan registers to the
MCE: server-scan is the source of truth for servers and VMs, the user). A new
measure is code; a new policy of a known kind is a file. No list of who is
over a limit is kept: Wingman measures it.

**2. A limit blocks growth and keeps what is already over.** A change that
takes a cluster or an MCE over its limit, or further over it, is refused,
naming the policy: a create, Edit cluster, a scale, a flavor rollout, and
Install servers for `mce-servers`. A cluster or MCE already over may shrink
and take any change that does not grow it.

**3. A replacement applies at once to what is new, and to existing clusters
only with a change that rolls the NodePool anyway, as an option:**

- The create form, the flavor editor and new NodePools offer `to`, never
  `from`; a flavor that lists `from` is flagged, and its next version swaps it.
- **Edit cluster**: when the edit already changes a NodePool's machine configs
  or tuning, the review offers the swap for that NodePool as a ticked
  checkbox; the person may untick it. Never with a change of replicas,
  owners or labels only.
- **A flavor's rollout** carries it, since the new version lists `to`. A
  flavor cluster takes it only that way, so an edit never breaks the
  flavor's lock (ADR-0075 point 2).
- **The cluster page** shows a pending replacement with an **Apply** button
  that opens its own MR, for a cluster no other change will reach before the
  deadline; after the deadline it is overdue.
- **A network-config replacement** is riskier: if the target template does
  not fit a server's NICs, its nodes come back without network, and Wingman
  cannot check that. Its review says so, and the Policies page suggests
  **Apply** on one cluster per hardware type first.
- **Upgrades** would be the best carrier (every node is replaced), but the
  upgrade-cluster workflow writes the file itself (ADR-0055): carrying a swap
  needs the workflows team to accept it. Until then, not offered there.

**4. Policies are created and changed in Wingman.** A policy is an
infrastructure object (the user, 2026-12-18): the **Infrastructure** workspace
gets a **Policies** page in its sidebar, beside Customer MCEs and Inventory
Management, admins only like the rest of the workspace. It lists each policy,
what it measures, and what is over it or still on `from`, linked. **New policy** is a short form per kind (a limit: measure
and maximum; a replacement: `from` and `to` from the `mc-files` catalogue, `to`
must exist, an optional deadline) with a live preview of its effect ("3
clusters are over 40 today: they are kept, and cannot grow"). Saving opens the
MR; editing or removing a policy does the same.

## Alternatives rejected

- **Policies as chart values or deployment settings**: no review, no history,
  and a change needs a deployment.
- **Refusing everything over a limit**: existing clusters and MCEs over it
  would become uneditable.
- **Forcing the swap into every change**: a "+1 node" edit would roll the
  whole NodePool (the user: bad practice).

## Consequences

- Day1 reads `policies/` like `mc-files/`, cached, and checks every write path
  listed in 2 and 3.
- The check of `mce-servers` depends on server-scan answering; when it does
  not, Install servers refuses with that reason, as it already does for
  its own reads.
- Built in stages: (a) the files, the Policies page and New policy; (b) the
  limits; (c) replacements in the create form, the flavor editor and Edit
  cluster; (d) Apply on the cluster page. Upgrades follow if the workflows
  team accepts.

## Verification

Stage (a), the files, the Policies page and New policy:

- `apps/day1-service/tests/unit/domain/test_policies.py`: the fixture
  policies parse and name what `mc-files/` offers; every rule of the
  document (an unknown key, measure or kind, `from` equal to `to`, `nm-conf`
  as a machine config, a hardware type twice) is refused at its path; the
  file is written with its own key names and a plain YAML date, and a
  limit and a replacement round-trip (property tests); `to` and the
  hardware types are checked against the catalogue.
- `apps/day1-service/tests/unit/domain/test_policy_effects.py`: the
  measure, growth refused and what is over kept, the swaps (by name, by
  the template the CI renders from, a target already listed), and which
  NodePools an edit changes.
- `apps/day1-service/tests/api/test_policies_api.py`: the list with what
  each policy finds (with and without server-scan), a preview that writes
  nothing, create, change and remove as day1 MRs another admin approves,
  a viewer refused, a broken file listed with its error, a stale edit,
  and a review edit of a policy file kept a policy.
- `packages/wingman-core/tests/unit/domain/test_mr_conventions.py`: the
  policy title and footer parse (ADR-0007).
- `apps/web/lib/policies.test.ts`: the form round-trips each kind, sends
  nothing incomplete, and the status and preview sentences.
- `apps/web/e2e/tests/policies.spec.ts`: the page in Infrastructure's
  sidebar, limits then replacements with what each finds, opened to who
  (linked), New policy for a limit, a replacement and a network
  replacement with its live preview, Edit and Remove as MRs guarded by the
  read, and a viewer refused.

Stage (b), limits block growth and keep what is over:

- `apps/day1-service/tests/api/test_policy_limits_api.py`: a create over
  the node limit refused and one at it accepted; Edit cluster refused
  growing over it; a cluster already over kept, shrinking and taking
  other edits; the edit of a pending MR refused growing; a Scale and a KV
  cluster's create refused; the cluster's nodes against each limit (a
  viewer refused); Install servers refused over the server limit and
  accepted within it, and refused when server-scan does not answer.
- `apps/web/e2e/tests/policy-limits.spec.ts`: `46 / 40 nodes` under the
  header when over and nothing when within, an edit's refusal naming the
  policy, and Customer MCEs marking an MCE over its server limit.

Stage (c), replacements:

- `apps/day1-service/tests/unit/domain/test_policy_swaps.py`: two
  replacements on one NodePool written as one change, comments kept; a
  layout the editor cannot handle left as sent, with the reason.
- `apps/day1-service/tests/api/test_policy_swaps_api.py`: the catalogue's
  `replacements`; no offer for a replicas-only edit; both offers, ticked,
  for an edit of a NodePool's configs, written in that NodePool only and
  the CI block kept; an unticked offer not written; none for a flavor
  cluster; none for an edit that does not parse; a viewer refused.
- `apps/web/lib/machine-configs.test.ts`: what replaces a config or a
  hardware type, not offered for a new pick but kept on its entry, and the
  nodepool defaults starting with `to`.
- `apps/web/e2e/tests/flavor-create.spec.ts`: the create form starts a
  nodepool with `to`, never offers `from`, and marks a flavor's `from`.
- `apps/web/e2e/tests/policy-replacements.spec.ts`: Edit cluster's review
  checkboxes, ticked, the network risk line, an unticked one left out of
  the MR, and none for a replicas-only edit.

Stage (d), Apply:

- `apps/day1-service/tests/api/test_policy_apply_api.py`: a cluster's
  pending replacements and their NodePools, overdue past the deadline;
  Apply's MR swapping every NodePool (`Modify cluster <name> to policy
  <policy>`); refused for a flavor cluster and where nothing is listed,
  guarded by the read, an admin's alone.
- `apps/web/e2e/tests/policy-apply.spec.ts`: the pending line (`pending`,
  `overdue`), Apply's confirmation and its MR, a network one's risk, and a
  flavor cluster's link to its flavor instead of Apply.

## Notes from the build (2026-12-18)

What the build decided where the decision above left it open.

- **The API is the file's shape.** A policy is sent and returned as its
  file (`apiVersion`, `kind`, `metadata`, `spec`); one more check,
  `catalog_problems`, holds `to` and the hardware types to `mc-files/` at
  save, and lists them as `problems` on a stored policy (the catalogue may
  change after it). A policy file that does not parse is listed with its
  error and counts for nothing. An MR is `[Wingman/Day1] {Create|Update|
  Delete} policy <name>` (`ResourceType.POLICY`, ADR-0007); a viewer's
  Approvals never lists one, and a review edit of a policy file must stay
  a policy. Every policy route is an admin's, reads included, and so are
  the cluster page's policy lines.
- **`cluster-nodes`** counts a NodePool without a whole number of replicas
  as the chart renders it: 1. It is checked at a create and its preview,
  Edit cluster, the edit of a pending MR, a Scale and a KV cluster's
  create. A flavor's sync and rollout are not checked: a flavor sets no
  replicas (ADR-0040's 2026-12-03 amendment) and a zone at 0 writes no
  NodePool (ADR-0075), so neither grows a cluster.
- **`mce-servers`** counts the rows server-scan has with the MCE's name,
  in any state; server-scan is read only when such a limit exists, and
  not answering refuses Install servers (`502`). The fixtures' limit is
  20, not production's 240, so the fake fleet's `ocp4-prod-mce-site1-a`
  (23 servers) shows over; the inventory tests about the add-server
  workflow drop it.
- **New things get `to`** in the web's pickers (the catalogue answer lists
  the replacements): the nodepool defaults start with `to`, `from` is not
  offered for a new pick, and an entry that still lists it says `replaced
  by …`. Day1 does not refuse `from` at create or flavor save: a flavor
  that lists it is flagged (the Policies page, its entries in the editor)
  and still creates, so a flavor is never blocked by a policy merged after
  it; its next version swaps it.
- **Edit cluster** offers a swap for a NodePool whose configs (as a set)
  or tuning the edit changes, and for one it adds, matched with the file
  on main by name and InfraEnv. Day1 writes the ticked swaps into the
  edited text (`POST /clusters/{name}/policy-swaps`) and the review sends
  that text, so the diff shown is the MR. The edit of a pending MR checks
  the limits but offers no swap.
- **Apply** opens a `Modify cluster <name> to policy <policy>` MR through
  Edit cluster's own checks; the confirmation lists the NodePools that
  roll (no diff: the MR has it). A flavor cluster's line links its flavor.
- **Upgrades** carry nothing, as decided above.
