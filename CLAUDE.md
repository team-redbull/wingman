# CLAUDE.md

Orients a Claude Code session on this repo; loaded every session, so it holds
only what an agent would get wrong without it. Start with
[docs/README.md](docs/README.md) (where every doc lives) and
[docs/architecture.md](docs/architecture.md) (the processes, the systems
around Wingman, the layers). `README.md` is the human quickstart,
`DEVELOPMENT.md` the developer guide, `docs/ecosystem/README.md` how Wingman
fits the team-redbull platform (read it before changing day1 or day2). A
release that needs operator steps adds a guide to `docs/upgrade/`, which an
agent inside the disconnected environment follows. The session history is `docs/notes/session-log.md`. Personal, untracked notes
(live sandbox URLs, local tokens) are in `CLAUDE.local.md`.

## What this is

Wingman is the team's self-service portal for OpenShift hosted clusters:
day1 (create, edit, delete a hosted cluster) and day2 (install and configure
charts on clusters). GitLab is its only store: every change is a merge request
into the day1 values repo (`gitops-day1/platform-config`) or a team's day2 repo
(`sigs/<team>`), and ArgoCD applies what is merged. Monorepo: `apps/web`
(Next.js 16), `apps/day1-service` and `apps/day2-service` (FastAPI),
`packages/wingman-core` (the shared core), `deploy/helm/wingman/` (Helm),
`dev/gitlab-fixtures` (production-shaped repo trees for tests and local GitLab).
The repo is `team-redbull/wingman` (public; the old `LiadYahav/wingman` is
not used), the images `ghcr.io/team-redbull/wingman-{day1,day2,web}`, and each
release's chart goes to redbull-platform, whose Argo CD deploys it (ADR-0070).

## Standing project conventions — follow without being re-told

Explicit user instructions; violating one is a real mistake, not style.

1. **The quality bar is server-scan and herzi** (the team's best repos, in
   team-redbull). New code, tests, CI, docs and repo hygiene must not be below
   them. When unsure how to do something, look at how they do it.
2. **Git: commit and push after each completed stage**, on a feature branch,
   with Conventional Commit subjects (`feat:`, `fix:`, `docs:`, `ci:`,
   `test:`, `refactor:`). One unit of work per commit. Never push to `main`
   directly; merges go through a PR. The subjects since the last release set
   the next version (ADR-0031): any `feat:`/`feat(<scope>):` makes the merge a
   minor, any `!` before the colon (`feat!:`, `fix(day1)!:`) a major,
   otherwise a patch. Only subjects count: a `BREAKING CHANGE:` footer alone
   does not.
3. **This repo is public.** Never commit live URLs, tokens, internal hostnames,
   or findings about private systems (e.g. the production export in
   `~/Downloads/stack-export`). Put them in the git-ignored `CLAUDE.local.md`.
4. **Layers are enforced** (ADR-0001): domain → ports → application →
   infrastructure/observability → web. `uv run lint-imports` must pass. New
   external systems get a port, an adapter and a fake (DEVELOPMENT.md); never
   a client call from a router.
5. **GitLab only through `GitLabPort`** (ADR-0002). Service code reaches
   GitLab through the port and its adapter; nothing imports python-gitlab.
6. **Writes are guarded and never retried** (ADR-0006): updates carry the
   read's `last_commit_id`, merges carry the reviewed `sha`, and an
   `AmbiguousWriteError` is surfaced, not retried.
7. **An MR is `(project, iid)`** and the branch/title/description formats in
   `wingman_core.domain.mr_conventions` are a contract (ADR-0007).
8. **Errors are RFC 9457 problems** (ADR-0004). Raise `AppError` subclasses;
   never `HTTPException`; never swallow a read error.
9. **Metrics names and labels are a contract** (ADR-0010,
   `docs/ops/metrics.md`). No unbounded label values.
10. **Exact pins, one lockfile** (ADR-0003). `uv sync --locked` must pass. No
    Dependabot/Renovate; CI is kept current by hand (`docs/ops/ci-maintenance.md`).
11. **Docs change in the same commit as the code.** A new decision gets an ADR
    (template in `docs/adr/README.md`); a superseded one is marked, never
    deleted.
12. **Use parallel agents** where work splits into independent pieces.
13. **Every create starts the platform's `provision-cluster` workflow**
    (the user, 2026-11-23: "it's production"; ADR-0042's amendment). The team
    has switched: Wingman opens no create MR of its own, and the workflows
    orchestrator is a required dependency (`WORKFLOWS_API_URL`; the chart's
    `workflows.url`). Production refuses to start without it; development
    and tests run on the in-memory `FakeProvisionWorkflow`. Wingman still owns
    every other day1 change by its own MR (edit, delete, sync, import,
    rollouts). The orchestrator API has no auth; that is accepted.
14. **Site and MCE are read-only in Wingman** (user decision 2026-11-07).
    Wingman never creates them; MCE onboarding happens elsewhere. Customer
    MCEs' Create MCE is a preview of the vision (the user, 2026-11-24): its
    form works, its Create stays disabled with the reason, and it calls no
    API and writes nothing (ADR-0018's amendment).
15. **Don't add network policies** — they cause connectivity issues.
16. **Files and functions stay small** (ADR-0056): a source file ≤ 500 lines
    (a test ≤ 800), Python complexity ≤ 12, a web function ≤ 200 lines and
    complexity ≤ 30. `scripts/file-size-baseline.txt` and the per-function
    `noqa`/`eslint-disable` exemptions may only shrink: never add one, split
    the code. The ADR says where a router's schemas, a page's logic and pure
    helpers go.

## Where the work stands

Shipped features: README.md's feature table, with each one's ADR. **Not done
yet, in order:** (1) the architect's answers (`docs/ideas/architecture-fit.md`);
(2) flavors v2's "Left for later"; (3) ecosystem features (`docs/ideas/`).

## Key technical facts (cross-cutting traps)

- **Every file in `sites/<site>/mces/<mce>/hostedClusters/` becomes an ArgoCD
  Application**, and an empty one fails the generator. Never write a
  placeholder (`.gitkeep`) or sidecar there.
- **The cluster file is a values file** for the hostedclusters-setup chart:
  `owner`, `mastertag`, `nodepool[]` (`infraEnvName`, `replicas`, `labels`,
  `configs`). `vlanId` and `dhcp_values` are written by the provision-cluster
  workflow, in the commit that pushes a new file on its branch
  `provision-cluster/<stem>` (allocate-segment writes no file since workflows
  `ff1aba7`); `mcFiles`/`mcConfigMap`/`tuningConfigmap` by CI. Wingman writes
  none of them, and must expect CI's commits on its MR branches.
- **`clusterName` differs**: production's ApplicationSet strips `ocp4-` from
  the file name (HostedCluster `ocp4-prod-x-site1` in `hcp-prod-x-site1`); the
  GitHub sandbox keeps it. Day1 follows `DAY1_CLUSTER_NAME_STRIP_PREFIX`
  (default `ocp4-`; `""` for the sandbox; ADR-0015).
- **Naming convention** `ocp4-<env>-<name>-<site>[-<seq>]`; the chart derives
  the day2 `<env>` from the MCE name and fails on names that don't follow it.
  Sites may contain dashes: match a name against its site folder, never split
  it (ADR-0014).
- **GitLab is asynchronous in places**: an MR's stored diff, its mergeability
  and its `sha` after a push are computed by background jobs, and a merged
  source branch is deleted later. The adapter handles the first three (a
  merge checks the branch head itself); don't assume the fourth.
- **A read's `last_commit_id` is the commit the repo was read at**, not the
  file's own last change (ADR-0035). It is a valid write guard, since GitLab
  checks "changed since that commit". Never decide staleness with
  `expected != current`: use `RepoReads.changed_since`. For "changed by, at",
  use `last_change`.
- **Every chart value is in `values.schema.json`** (ADR-0059), which refuses
  any other key: a new value gets its schema entry in the same commit, and a
  dropped one stays there, marked deprecated. A container that writes a file
  needs an `emptyDir` (read-only roots; `docs/ops/images.md`).
- **ty honours only `# type: ignore` or `# ty: ignore[rule]`**, never a
  mypy-style `# type: ignore[code]` (ADR-0008).
- **vulture fails on a name nothing in Python reads**: a response field only
  the web reads, an enum member only looked up by value. Add it to its group
  in pyproject.toml's `[tool.vulture]`; delete what is truly unused.
- **Next.js 16 / React 19 / Tailwind 4 / zod 4** differ from older docs. Read
  `apps/web/AGENTS.md` and `node_modules/next/dist/docs/` before frontend edits.
  `apps/web/proxy.ts` replaces middleware.

## Verifying your work

```bash
uv sync --locked --all-packages --all-groups --all-extras
scripts/gate.sh                    # everything CI runs, in CI's order
scripts/gate.sh ci                 # actionlint, zizmor, shellcheck (pinned tools, scripts/ci-tools.sh)
scripts/gate.sh python             # the Python half, incl. the requirement-export drift check and file sizes
scripts/gate.sh web                # npm ci, npm audit (allowlist), lint, typecheck, build
PLAYWRIGHT_CHANNEL=chrome scripts/gate.sh e2e   # the mocked Playwright suite (Playwright's own download hangs here)

# After any pyproject.toml change: relock and re-export, commit all three
uv lock && scripts/export-requirements.sh
# Images, from the repository root (docs/ops/images.md)
podman build -f apps/web/Dockerfile -t wingman-web:dev .

# Real GitLab (podman; ~8 GB VM, see the script header)
scripts/dev/gitlab-up.sh token     # start local GitLab CE 19.5.3 and make the dev token
uv run python scripts/dev/seed_gitlab.py --token wingman-local-dev-token-0001
WINGMAN_TEST_GITLAB_URL=http://localhost:8929 WINGMAN_TEST_GITLAB_TOKEN=wingman-local-dev-token-0001 \
  uv run pytest -m live_gitlab     # the GitLab contract against real GitLab

# A day1 cluster file through the chart, as ArgoCD renders it
helm template <cluster> <chart-dir> -f sites/configValues.yaml -f sites/<site>/values.yaml \
  -f sites/<site>/mces/<mce>/values.yaml -f <cluster-file> --set-string clusterName=<cluster>,site=<site>,mce=<mce>
```

Web: `npm run lint --workspace=web` (eslint and knip), `cd apps/web && npx tsc
--noEmit`, `npx vitest run`, `npm run build --workspace=web`. Playwright:
`npm run test:e2e:mocked --workspace=web` runs every spec but `live-*` (CI
runs it in two shards); the `live` specs need a running stack on a disposable
GitLab (`apps/web/README.md`). Traps: route mocks match LIFO; SSE keeps the
network busy, so wait on `domcontentloaded`, never `networkidle`; any
unmocked endpoint's 401 redirects to `/login`; with `PLAYWRIGHT_CHANNEL=chrome`
on macOS a run can hang after its last test (`pkill -f GoogleUpdater.app`);
locally Playwright reuses whatever listens on :3000, so when another checkout
may be serving there, start your own (`PORT=31xx npm run dev`) and set
`PLAYWRIGHT_BASE_URL`.

Then the step no command covers: re-read the docs your change made wrong.

## Running the services

- From the repo root: `uv run uvicorn wingman_day1.main:app --port 8001`,
  `uv run uvicorn wingman_day2.main:app --port 8002`. Settings are in each
  service's `settings.py` plus `wingman_core.settings`; README.md lists them.
  The token is `GITLAB_TOKEN` (not the legacy `GITLAB_ACCESS_TOKEN`).
- No GitLab needed: `WINGMAN_ENVIRONMENT=development WINGMAN_GIT_BACKEND=fake`
  seeds an in-memory GitLab from `dev/gitlab-fixtures`. Local login:
  `DEV_AUTH_ENABLED=true` and a `DEV_AUTH_SECRET` of 32+ characters (day1),
  sent as `secret` to `POST /api/auth/dev-login`.
- Roles come from OpenShift groups (`WINGMAN_ADMIN_GROUPS` /
  `WINGMAN_VIEWER_GROUPS`) and travel in the app JWT; both services share
  `JWT_SECRET_KEY`. `AdminUser` guards writes, `CurrentUser` reads.
- Every merge to main is a release (ADR-0030, ADR-0031, `docs/ops/images.md`):
  CI computes `X.Y.Z` from the commit subjects, tags `v<X.Y.Z>` and pushes the
  three images, then its `platform` job writes the chart into
  redbull-platform's `gitops/charts/wingman/` (a cluster's settings are that
  repo's `gitops/overrides/wingman.yaml`, never the copy; no secret in either:
  `secrets.existingSecret`). Deploy `X.Y.Z`, never `latest` or a `sha-` tag; a
  manual production build is of a release tag and named by its version. Only
  GitHub can run the publish jobs.

## Where to continue right now

**This section holds exactly one entry — the most recent unit of work.** When
you finish yours, move this entry to the top of `docs/notes/session-log.md`
and write yours here.

**2026-12-12 — 3.78.1 to 3.80.5: max health on installs, a `dev` environment, warm day2 reads, code organisation done.**
- **Max health** (3.78.2, 3.79.0, ADR-0057's 2026-12-05 amendments): the
  platform's add-server-to-mce takes `max_health` instead of
  `allow_unhealthy` (orchestrator v0.1.110 and later; an older one refuses
  only an install below HEALTHY, `docs/upgrade/3.78.1-to-3.78.2.md`).
  Install servers has one Max health selector for both tabs: Let the pool
  pick sends `{count, max_health}`, Choose servers lists only the servers
  within it.
- **A KV cluster's VMs say "available"** (3.78.3, ADR-0074's 2026-12-05
  amendment); each VM's node comes from server-scan's list since
  server-scan 7.9.0 (`vm_host`), with no Wingman change.
- **A rollout's plan is reused only while its inputs are equal** (3.79.2,
  ADR-0044's 2026-12-06 amendment, `application/rollout_plans.py`): the
  flavor, both catalogs and the cluster file, not the flavor version alone.
- **`dev` is a fourth environment** (3.80.0, ADR-0014's 2026-12-08
  amendment): `ocp4-dev-…` names, `sites/<site>/dev/` in a team's day2 repo,
  a default's `values-dev.yaml`; MCE placement still offers prod and prep
  only.
- **day2 keeps its reads warm while it is used** (3.80.2, ADR-0041's
  2026-12-11 amendment): every 45 s, while a logged-in day2 request came in
  the last 30 minutes, it reads the teams, each repo's head, Wingman's
  access and the chart repos looked up again (`Activity` and
  `start_keep_warm` in `wingman_core.infrastructure.warm_up`); a chart
  repo's project and versions may be 10 minutes old; the metric
  `wingman_keep_warm_rounds_total{outcome}`. `scripts/dev/bench_day2_reads.py`
  measures the reads.
- **Code organisation is done** (3.79.3 to 3.80.5, all five steps of
  `docs/ideas/code-organisation.md`, ADR-0056's amendments): day2's
  `application/changes/` and `application/authoring/`, day1's
  `composition/` package and `Off(why)`, the pages as
  `components/<area>/…` with tested models, `lib/api/day2/` and
  `useCatalog`, day1's ports by area, `types/day1/`, `lib/scale/`,
  `lib/upgrade/` and `useListState`. The size baseline has 5 files left.
- CI runs vulture (3.79.1); the "Also draws from" e2e no longer waits for a
  placement request the form rightly answers from cache (3.80.1).

**Next:**
- The lab's `day1.excludedAgentLabels: ["redbull.io/claimed"]` (a
  redbull-platform PR, on the user's OK): the lab's specs template already
  writes it.
- The KubeVirt collector on the lab (on the user's OK): the facade's Secret
  and a redbull-platform override turning `collectors.kubevirt` on. A run by
  hand on 2026-12-05 showed the KV cluster's VMs and was undone.
- A dashboard panel for `wingman_keep_warm_rounds_total` (the chart's
  `dashboards/wingman.json` has none yet).
- Code organisation's proposals, not done: `lib/` areas for node types and
  zones, the KV clusters, approvals and add-ons; one filter bar for
  Approvals and the audit log; the 5 files left in the baseline; the two
  names that wait for the user (spec or flavor, operators or add-ons).
- Removing the zone-label split, when the user confirms the team's choice.
- Logical nodepools left for later (ADR-0072): Edit cluster changing a
  logical nodepool's config in every zone at once, Scale per logical
  nodepool, a NodePool for a zone an MCE gains later.
- The team: server-scan's zone per server (ACI leaf, in progress);
  add-server-to-mce labelling Agents by zone; the seed name; ADR-0069's
  open questions.
- Deferred by the user: operator versions like OperatorHub (branches
  `roiblum/operator-channels`, `roiblum/operator-channels-web`, no PR).
