# ADR-0079: A change freeze is a policy: a red button opens it, a second admin approves it, and every write in its scope is refused until it ends

Date: 2026-12-19
Status: Accepted (the user, 2026-12-19: "Ok I am approving the freeze")

## Context

ADR-0076 made platform policies files in the day1 repo, changed by merge
request and approved by a second admin. The user (2026-12-19) asked for a
change freeze on top of them, "as a RED button. Telling there is no change
and give a reason and a time": an incident, a holiday, a migration. Their
decisions:

1. **A second admin must approve a freeze.** Pressing the button opens a
   merge request, like any policy.
2. **Scope:** the whole platform by default; the form may narrow it to
   chosen sites and MCEs.
3. **Start:** now, or a time picked ahead (a holiday freeze), shown as
   upcoming until it starts.

## Decision

**1. A freeze is a third kind of policy**, `policies/<name>.yaml`, beside a
limit and a replacement (ADR-0076). Its name starts with `freeze-`, and only
a freeze's does, so a merge request that touches only freezes is known by
its paths:

```yaml
apiVersion: wingman.io/v1
kind: Policy
metadata:
  name: freeze-20261219-1000
spec:
  freeze:
    reason: Incident in site1
    from: '2026-12-19T10:00:00Z'    # optional: absent, from when it merges
    until: '2026-12-21T18:00:00Z'   # required, after from
    scope: {sites: [site1], mces: []}   # empty or absent: the whole platform
```

Times are UTC in the file and local in the browser. Several freezes may
exist at once. A freeze is **upcoming** before `from`, **active** from
`from` (or, without one, from the moment its file is on the default branch)
until `until`, and **ended** after. Nothing is written when one starts or
ends: Wingman reads the time.

**2. The red button.** An admin's top bar has a red **Freeze changes**
button. Its dialog asks for the reason, the end (a date and time), the
start (Now, or a picked time) and the scope (the whole platform, or sites
and MCEs from the day1 repo). Saving opens the policy's merge request
(`[Wingman/Day1] Create policy freeze-…`), and the dialog says it waits for a
second admin; while it is open, admins see a quiet "freeze waiting for
approval" line in the top bar.

**3. While a freeze is active, everyone sees it and every write in its
scope is refused.**

- **A red bar in the top bar of every page, for everyone**, viewers
  included: "Changes frozen until <local time> · <reason> · <scope>", one
  line, in place of the bar's empty middle so nothing on the page moves.
  Who opened it, when a second admin's approval merged it, and its start
  and end are in its hint (Wingman merges as its service account, so the
  approver's name is not recorded: the merge time is). A viewer's scope
  names sites, never MCEs (ADR-0068).
- **Day1 and day2 refuse every write in scope** with a new problem, `423
  CHANGES_FROZEN` (appended to ADR-0004's codes), whose `details` carry the
  policy's `name`, `reason` and `until`.
- **What a write targets** is read from the files it changes, as the
  platform's own folders say it: `sites/<site>/mces/<mce>/...` (a hosted
  cluster's file in day1) and `sites/<site>/<env>/mces/<mce>/...` (a
  destination's values in a team's day2 repo) are that site and MCE;
  `sites/<site>/...` that site; anything else (flavors,
  policies, machine configs, tuning profiles, a team's catalog and fleet
  defaults) is the platform. A workflow start targets its MCE (and the
  MCE's site).
- **The scope rule.** A whole-platform freeze blocks every write. A scoped
  freeze blocks a write that targets one of its sites or MCEs, merging such
  a merge request included. A platform-wide object is blocked only by a
  whole-platform freeze.
- **The write paths**: every day1 and specs merge request (cluster edit,
  delete, sync, import, Apply, a rollout's, a flavor's save, a policy's or
  a config's, excluded Agent labels), every workflow start (provision-cluster
  for a create or a KV cluster, Scale, an upgrade and its approval, Install
  servers, an uninstall), the edit of a pending merge request, merging in
  Approvals, and day2's add-on writes and merges. Day1 checks at the one
  writer every merge request goes through, at each workflow port and in
  Approvals; day2 at the GitLab port its use cases write through (each
  commit, approval and merge), asking day1 for the freezes
  (`GET /api/day1/freezes`, as the service, an admin) as it already asks for
  a cluster's flavor add-ons, and refusing (`502`) when day1 does not
  answer: the freeze is then unknown, never none. An upgrade may still be
  paused or aborted, and an agent proposal rejected: they hold changes back.
- **Always allowed:** a merge request that creates, changes or removes a
  freeze, and merging it; otherwise nobody could lift one. A read, and a
  preview, never are refused.
- **Write buttons are disabled** in scope, with the freeze in their hint,
  so nobody fills a form to be refused.

**4. Lift.** An admin's **Lift** on the bar opens a merge request that sets
`until` to now (one not yet started is removed instead); a second admin
approves it too.

**5. The Policies page** has a Freezes section, each freeze active,
upcoming or ended. The Infrastructure overview's Attention card counts the
active and the upcoming ones.

**Out of scope:** runs already started (Wingman cannot stop a workflow),
merges done in GitLab itself, and the platform's CI and workflows, which
could read the same files later, a separate step with the team.

## Alternatives rejected

- **A setting or a feature flag**: no second admin, no history, and turning
  it on needs a deployment.
- **A freeze in each service's memory**: lost on restart, different per
  replica.
- **Refusing by route**: a route does not know its target; the files a
  write changes and a workflow's MCE do.

## Consequences

- A freeze written by hand in GitLab counts as soon as it is on the default
  branch (the cache TTL, or the webhook).
- Day2 depends on day1 for every write: a day1 outage refuses day2's
  writes. Each ask is counted as `dependency="day1"`, `operation="freezes"`
  (ADR-0010).
- A rollout's cluster MR refused by a freeze is a failed one, tried again
  on the next run (ADR-0044).

## Verification

- `packages/wingman-core/tests/unit/domain/test_freezes.py`: upcoming,
  active, ended; what each folder targets; the scope rule; freeze files
  are no target.
- `apps/day1-service/tests/unit/domain/test_freeze_policy.py`: the
  document, UTC, the `freeze-` name, a new freeze's scope and end.
- `apps/day1-service/tests/api/test_freezes_api.py`: the board and its
  viewer redaction; a freeze waiting for approval, then active; `423` on a
  cluster's edit and delete, a create, Scale, an upgrade, Install servers, a
  KV cluster, a flavor, a policy, merging and editing a pending MR; Lift,
  never refused; an upcoming freeze refuses nothing.
- `apps/day1-service/tests/unit/application/test_frozen_workflows.py`: an
  upgrade may still be paused, aborted or a proposal rejected.
- `apps/day2-service/tests/api/test_freezes_api.py` and
  `tests/repo/test_day1_flavors_contract.py`: day2's `423`, the platform's
  team defaults, merges, and `502` without day1.
- `apps/web/e2e/change-freeze.spec.ts`: the button and its dialog, the bar
  for an admin and a viewer, a disabled write with its hint, Lift.
