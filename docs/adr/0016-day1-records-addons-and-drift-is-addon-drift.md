# ADR-0016: Day1 records a spec's addons and their overrides; it never writes day2, and unknown drift is not "in sync"

Date: 2026-11-07
Status: Accepted; superseded in part by ADR-0025 (version differences), ADR-0036 (drift also compares the flavor's locked values) and ADR-0044 (a flavor's rollout asks day2 for the add-ons a new version needs); amended 2026-11-25 by ADR-0037's amendment (a sync and an import ask day2 too); amended 2026-12-17 (ADR-0075, point 9: a flavor's add-ons stay on its clusters, and day2 asks day1 what a cluster's flavor lists); amended 2026-12-19 (day1's own session towards day2 is an admin, so a KV cluster's add-ons are read)

Since ADR-0044 (2026-11-12), when a flavor's new version lists add-ons a
cluster lacks, day1 asks the day2 service to open their install MRs (one
per team, with an admin service session) and links them from the
cluster's rollout MR. Day1 still never writes a day2 repo itself: day2
opens its MRs under its own rules.

## Context

A spec lists day2 addons (`spec.day2.addons`), each with fields the creator
may override. The legacy create accepted `addon_overrides` and dropped
them; the addons were never installed and showed up later as "missing"
drift, whose "Fix" installed them with no overrides. Legacy drift also
re-rendered the template with stored inputs to diff the file, but no inputs
were stored, so YAML drift always reported "not drifted", and a failed day2
call also counted as "not drifted".

Day2 is being rewritten against the new gitops-day2 layout (env levels,
fleet defaults, exclusions, version pins); how an addon is installed there
is day2's decision.

## Decision

- At create, the spec's addons and the user's override values (keyed
  `team/name`; an override for an addon the spec does not list is a 422) are
  recorded in the cluster file's header (ADR-0012) and in the MR
  description. Day1 does not open day2 MRs or call day2's write API.
- Drift is addon drift: every spec addon must be installed (matched by
  `team/name`) at the spec's version, as day2 reports it. Each drifted addon
  carries the override values recorded at create, so installing it keeps
  them.
- A cluster whose drift cannot be determined (its spec is gone or
  unreadable, day2 did not answer) is `unknown`, `is_drifted: null`, with the
  reason. The summary returns every cluster, so one failure never hides the
  rest and never reads as "in sync".
- YAML drift and `POST /clusters/{name}/sync-yaml` are removed: without
  stored inputs there is nothing to re-render, and the file legitimately
  changes after create.
- Day1 asks day2 with its own short-lived viewer session
  (`system:wingman-day1`), not a forwarded user token, so the cached answer
  does not depend on who asked first. (*An admin session since
  2026-12-19: the last amendment.*)

## Alternatives rejected

- **Day1 opens day2 install MRs at create**: couples day1 to a day2 API that
  is being rewritten, and installs onto a cluster that does not exist until
  the day1 MR merges.
- **A day1-owned file for the addon requests**: a second file per create
  (see ADR-0012).

## Consequences

- Installing a new cluster's addons is still a day2 action, now with the
  creator's values available to it.
- Day1 depends on day2's `GET /api/day2/clusters/{name}/addons` (with `mce`
  and `site`); the day2 rewrite must keep it or `HttpDay2Addons` follows it.

## Verification

`apps/day1-service/tests/unit/application/test_drift.py` and the
addon-override regression tests in
`apps/day1-service/tests/unit/application/test_clusters.py`.

## Amendment (2026-12-17): a flavor's add-ons stay on its clusters (ADR-0075, point 9)

[ADR-0075](0075-a-flavor-owns-what-it-declares-and-a-logical-nodepool-spans-node-types.md)
(accepted by the user, 2026-12-17) says who owns an add-on on a flavor
cluster: the add-ons the flavor lists are the flavor's, every other one
is the customer's. So day2 refuses to remove from a hosted cluster an add-on
its flavor lists at the version the cluster is on, matched by `team/name` as
drift matches them (whatever version is installed, ADR-0025). The refusal names
the flavor and version and says where the add-on goes from instead: "ocp4-…:
the add-on redbull/cluster-roles comes from its flavor gold v3; remove it from
the flavor instead" (`422 VALIDATION_ERROR`, `details.rule` `flavor-addon`,
with `flavor`, `version`, `addon`, `cluster`). The values the flavor sets on
its add-ons are unchanged: a starting point the customer may edit.

"Day1 never writes day2" holds; a read now goes the other way too. Day2
reads the day1 repo itself (ADR-0020), and the header there names a
cluster's flavor and version, but what that flavor lists at that version is
the specs repo's history, which day1 reads (`SpecCatalog.at_version`,
ADR-0044): a second reader in day2 would be a second truth. So day1 serves
`GET /api/day1/clusters/{name}/flavor-addons` (any signed-in user, a viewer's
cluster by its name alone, never a KV cluster), and day2 asks it through a
port (`ports.Day1Flavors`), its adapter (`infrastructure/day1_service.py`,
`DAY1_SERVICE_URL`, the chart's `http://wingman-day1:8001`) and a fake for its
tests (`infrastructure/fake_day1.py`). Day2 asks in the name of the admin who
removes, with a five-minute session it issues with the secret both services
share, as day1 asks day2 for a rollout's installs (ADR-0044); each call is
counted as `dependency="day1"`, `operation="flavor_addons"` (ADR-0010).

Day2 fails closed. A day1 that does not answer is `502
DEPENDENCY_UNAVAILABLE`; a flavor day1 cannot read at that version (gone, a
header with no version, a version its history lacks) is `422` `flavor-unknown`
with day1's reason. Nothing is removed on a guess, as a team whose access
is unknown is read-only (ADR-0043). Day1 is asked only for a hosted cluster
with a day1 file: the hub, an MCE hub and a UPI cluster follow no flavor.

Every other day2 path that could take an add-on off a cluster, checked:

- The bulk install and Deploy on specific MCEs only install.
- Edit add-on, its OCP-version pins and the fleet defaults (make one, edit
  one) change the add-on on every destination of a scope, never one
  cluster's folder. Making a default moves a cluster's own folder into it,
  and the Application stays (adoption, ADR-0053). Wingman writes no
  `exclusions.yaml` (ADR-0053's 2026-11-12 amendment) and cannot stop a
  default.
- An add-on that reaches a cluster as a fleet default, or by an env's values
  of one, comes from `defaults/`, not the cluster's folder: outside this
  rule, and never removed per cluster (`fleet-default-remove`). A flavor
  add-on that reaches its cluster only that way can still go by a hand edit
  of the team repo (an exclusion, the default's folder); drift then reports
  it missing (ADR-0036).
- Approving a merge request merges what it holds: a removal opened before
  this rule can still be approved. The rule applies when a removal is
  opened.

The web shows it where the removal is offered, on no new page: a hosted
cluster's charts page reads the same day1 answer for an admin, and a flavor
add-on's **Remove from this cluster** is disabled, its reason (the flavor
and version) beside it and as its tooltip. A read that fails blocks nothing
there: day2 is the guard.

Verification: `apps/day1-service/tests/api/test_flavor_addons_api.py` (the
version the header names, not the newest; unknown is `null`, never `[]`;
who may read it), `apps/day2-service/tests/unit/application/changes/test_remove.py`
and `tests/api/test_flavor_addon_removal_api.py` (the refusals, nothing
opened, asked in the admin's name, day1 not asked for an MCE hub),
`tests/unit/infrastructure/test_day1_service.py` (the adapter, its failures
and metrics), `tests/repo/test_day1_flavors_contract.py` (day2's adapter
and session against day1's app), `apps/web/components/addons/destination/model.test.ts`
(the reason) and `apps/web/e2e/tests/day2-charts.spec.ts` (the disabled
remove, and another add-on's still offered).

## Amendment (2026-12-19): day1's own session towards day2 is an admin

Found in production (2026-12-19), once a KV cluster was linked to a flavor
for the first time: its flavor drift said "day2 did not answer: day2
answered 404 listing addons of <the KV cluster>". Day1 asked day2 as
`system:wingman-day1` with the **viewer** role, and since ADR-0068 a viewer
is never told of a KV cluster, a seed or an MCE: day2 answers such a
viewer 404, as for a missing cluster. Every other read of the same add-ons
(the cluster's Add-ons tab, an admin's own calls) was 200, so only day1's
drift saw it. Two decisions met: this ADR's service session (a viewer) and
ADR-0068's rule (3.57), and ADR-0075's flavor add-ons (3.82) made a KV
cluster's drift ask day2.

- **Day1's own session towards day2 is an admin** (`composition/app.py`
  `SERVICE_USER`), as day2's own session towards day1 already is (ADR-0079).
  It is still short-lived (5 minutes), minted in process, and used for one
  read only: `HttpDay2Addons.installed` (installs are asked in the user's
  name, ADR-0044).
- **Nothing a viewer reads changes.** Drift is computed once for every
  cluster and cached; each route filters it per caller (`seen` and
  `shown`/`all_shown` in `api/v1/clusters.py` and `api/v1/specs.py`): a
  viewer's drift summary still has no KV cluster, and a viewer opening one
  still gets the missing cluster's 404. The cached answer still does not
  depend on who asked first, which is why day1 asks as itself at all.
- **Rejected: a service exemption in day2's viewer rule.** It would put a
  second, hidden kind of viewer into ADR-0068's one rule; the admin role is
  what a service that filters for its callers already is.

Verification: `tests/repo/test_day2_addons_contract.py` (day1's
`HttpDay2Addons` with the session day1 issues, against day2's app: a
tenant's and a KV cluster's add-ons are answered; the KV case fails with
the viewer role, as in production), and
`apps/day1-service/tests/api/test_cluster_kinds_api.py` (a viewer still
receives no KV cluster in the list, the drift summary or a drift read).
