# ADR-0026: A flavor lock is a fixed value the flavor enforces

Date: 2026-11-08
Status: Accepted; superseded in part by ADR-0029 (a configs rule for every nodepool, beside the positional locks); amended by ADR-0063 (the image mirrors are lockable) and ADR-0062 (a nodepool's scale-down policy is lockable); amended 2026-12-03 (a lock on `nodepools[<i>].replicas` is parsed and saved, never enforced); amended 2026-12-17 by ADR-0075 (an edit in Wingman may not break a lock)

## Context

A spec ("flavor" in the UI, ADR-0013) presets template inputs in
`spec.day1.values` and marked fields with `immutable_paths`. That list was a
form hint ("can't change after create"): nothing enforced it, and the
editor saved paths without values, so a "locked" field fixed nothing. User
decision 2026-11-08 (flavors v2, `docs/ideas/flavors-v2.md`): **a lock is a
fixed value in the flavor.** A locked field takes the flavor's value, a
create can't override it, and (stage 2) a later edit that changes it shows
as drift. An unlocked value is a preset anyone can override at create.

## Decision

**Presets and locks.** Every value in `spec.day1.values` is a preset
(prefilled, merged under what the create sends) unless its path is in
`spec.day1.locked_paths`.

**The field is renamed, with the old name read as an alias.**
`locked_paths` says what the list now means. `immutable_paths` is still
read, from spec files already in GitLab and from request bodies, as the
same list; it is never written or returned. A document with both is
refused. A spec saved again is stored with the new name.

**Paths are template-input paths** (`wingman_day1.domain.locks`):

    path  := name ( "." name | "[" index "]" )*
    name  := [A-Za-z_][A-Za-z0-9_]*
    index := "0" | [1-9][0-9]{0,2}

at most 253 characters (`owner_merkaz`, `nodepools[0].configs`). This is
the syntax the web form already used for `immutable_paths`.

**Only what drift can compare is lockable.** Each lockable input, and the
cluster-file key the shared template writes it to, is one row of
`LOCKABLE` in the domain, next to the template code, for stage 2's drift:

| Template input | Cluster-file key |
|---|---|
| `owner_merkaz`, `owner_anaf`, `owner_mador` | `owner.merkaz`, `owner.anaf`, `owner.mador` |
| `platform` | `platform` |
| `nodepools[<i>].replicas` | `nodepool[<i>].replicas` |
| `nodepools[<i>].configs` | `nodepool[<i>].configs` (network entries expanded, ADR-0027) |
| `nodepools[<i>].node_labels` | `nodepool[<i>].nodeLabels` |

Amended by ADR-0063 (2026-11-18): `image_content_sources` →
`imageContentSources` and `disable_idms_merge` → `disableIdmsMerge` are
lockable too, each as a whole value, compared as the chart merges them.

Amended by ADR-0062 (2026-11-18): `nodepools[<i>].scale_down_policy` →
`nodepool[<i>].annotations["redbull.io/scale-down-policy"]` is lockable, to a
policy (never to none), compared as text.

The inputs Wingman sets per cluster (`cluster_name`, `site`, `mce`,
`openshift_release_version` and the aliases `site_name`, `mce_name`) are
never lockable. The OpenShift version is chosen per cluster at create (user
decision); a flavor that presets `openshift_release_version` keeps it as
the create form's default, as before.

**At save** (`POST /specs`, `PUT /specs/{name}`) each locked path must
parse, be lockable, be listed once, and have a value in `spec.day1.values`
(a lock without one fixes nothing); at most 100 locks. Every broken rule is
a line of the 422's `details.problems`.

**At create** (and preview), a request that sends a value other than the
locked one for a locked path is a 422 naming the path, the flavor's value
and the sent one. A request may leave a locked path out, or send a list
that replaces the one the lock sits in (lists are not merged, ADR-0013):
the flavor's value is put in place either way. A lock on a nodepool
position the request does not have (`nodepools[1].replicas` with one
nodepool) is a 422. Values compare as JSON, except that a whole number and
the string of its digits are equal (the template writes both the same way,
and the current form sends numbers it edits as text); `true` is not `1`.

**Specs already in GitLab keep loading.** A stored lock that breaks the
save rules (a reserved input, a shape that is not lockable, no value) is
not enforced, and the API lists it in the spec's `warnings`, with every
other save rule the stored spec breaks.

**Locks are by position in stage 1.** `nodepools[0].configs` means the
first nodepool. How a flavor's nodepool locks apply to an imported cluster,
whose nodepools come in any number and order, is stage 2's decision.

## Alternatives rejected

- **Keep the name `immutable_paths`**: the meaning changed (a fixed value
  enforced at create, not a hint about later edits), and the old word is
  what the user wanted gone.
- **Rename without an alias**: every spec in GitLab, and the web form that
  sends `immutable_paths` today, would break at once.
- **Refuse a create that leaves a locked value out**: the person creating
  the cluster would have to resend a value they cannot change.
- **Allow any path**: stage 2 could not compare a locked input that has no
  cluster-file key, and a lock on a part of a list (`configs[1]`) would not
  match what the CI renders, which is the whole list.

## Consequences

- The create form shows locked values read-only and may send them or leave
  them out; it should prefill presets.
- `GET /specs` and `GET /specs/{name}` return `spec.day1.locked_paths` and
  `warnings` (`docs/notes/2026-11-08-flavors-v2-api-changes.md`).
- Stage 2 builds day1 drift on `LOCKABLE` and `enforced_locks`.

## Verification

- `apps/day1-service/tests/unit/domain/test_locks.py`: the path grammar
  (with a round-trip property test), lookup and assignment, the lockable
  table and its file keys, the save rules, enforcement and comparison.
- `apps/day1-service/tests/unit/domain/test_specs.py`: the alias, both names
  refused, stored specs that break the rules, the fixture flavor
  `agent-dell`.
- `apps/day1-service/tests/unit/application/test_flavor_rules.py` and
  `apps/day1-service/tests/api/test_flavor_rules_api.py`: locked values put
  back, conflicts and missing nodepools refused, presets overridable, legacy
  locks not enforced, and the API's 422s and `warnings`.

## Amendment (2026-12-03): a lock on a nodepool's replicas is parsed, never enforced

The user (2026-12-03): "amount of replicas I think it's weird to set up
before". A flavor says what a cluster is (its node type, configs, node
labels, tuning, scale-down policy, add-ons); how big it is, the replicas in
each zone, is each cluster's, set at create and changed over its life.

- `nodepools[<i>].replicas` keeps its row in `LOCKABLE`, so a flavor file
  that locks it still loads and a save that sends it is not refused (the
  save rules are unchanged: a lock needs a value), but it is **never
  enforced**: `enforced_locks` leaves it out (`locks.is_replicas_lock`), so
  `ClusterSpec.locks()` and `GET /specs`' `enforced_locks` never list it, a
  create may send any replicas and nothing puts the flavor's back, and value
  drift skips one handed to it anyway.
- Every other lock is as before.

Verified by `tests/unit/domain/test_locks.py` (saved as before, never
enforced, never put back) and `tests/unit/application/test_flavor_rules.py`.

## Amendment (2026-12-17): an edit in Wingman may not break a lock

ADR-0075, point 2 (the user, 2026-12-17: "Let's start building it, I am
approving"). The Context's "a later edit that changes it shows as drift" is
replaced for edits made in Wingman: such an edit is refused. Drift (ADR-0036)
stays the record of changes made outside Wingman (a push to GitLab, a file
written before the cluster joined its flavor).

- **What is checked.** Every write of an existing flavor cluster's file that
  a person proposes in Wingman: Edit cluster (`PATCH /clusters/{name}`,
  `ClusterService.modify`, and the excluded-Agent-labels MR that goes through
  it) and the edit of a pending merge request (`PUT /approvals/{iid}`). A
  flavor's sync and rollout move a cluster toward its flavor and are not
  checked (`application/flavor_locks.py`).
- **How.** Drift's own comparison (`value_drift`) against the flavor at the
  version the header names (ADR-0044), on the file before the edit and after
  it. A lock the file held before and does not hold after is refused, one RFC
  9457 problem line each, naming the file key (and the NodePool), the
  flavor's value and the way out: `owner.anaf: flavor gold v1.2.0 locks it to
  "56"; change the flavor instead (a new version reaches this cluster through
  its own merge request)` (`domain/edit_locks.py`). A lock already drifted
  before the edit blocks no unrelated edit, and is not refused when the edit
  leaves it drifted.
- **Per NodePool.** A position's lock holds on each NodePool of the flavor's
  logical nodepool there (ADR-0072), the configs and tuning rules on every
  NodePool; each is matched by the name the chart renders, so adding,
  removing or reordering another NodePool moves no lock, and a NodePool the
  edit adds must hold what the flavor locks there. Removing a flavor's
  nodepool is not refused (ADR-0075 rejects that alternative); drift reports
  it as before. Replicas are never a lock (the 2026-12-03 amendment).
- **The link.** An edit may not change the header's `# specName` or `#
  specVersion`: a new version comes through its own merge request (Sync to
  flavor, a rollout), another flavor through its import.
- **Not checked**, as before: a cluster whose header names no flavor, or no
  version, and one whose flavor was deleted (its clusters are no longer
  linked). A version the specs repo's history lacks is refused, since its
  locks cannot be read (`# specVersion: ... Sync to flavor first`); a GitLab
  error while reading the flavor is raised as GitLab's (503), never passed
  (ADR-0004).

Edit cluster names the flavor and version while the file is edited ("its
locked values can't be changed here").

Verified by `tests/unit/domain/test_edit_locks.py` (held, drifted before,
per NodePool by name, a NodePool added, a nodepool removed, replicas, zones,
the header) and `tests/api/test_edit_flavor_locks_api.py` (Edit cluster and
the pending-MR edit refused and allowed, no flavor, no version, a deleted
flavor, a version history lacks, GitLab down), and the e2e
`clusters.spec.ts` ("an edit that breaks the flavor's locks is refused").
