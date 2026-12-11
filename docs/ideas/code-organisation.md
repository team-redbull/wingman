# Code organisation, in five steps

**Status:** decided 2026-11-24 (the user's sequence, from a read-only review
of main at 3.58.0). All five steps are done: 1 to 3 in 3.58.1 to 3.79.6,
step 4 in 3.80.3 (the web) and 3.80.4 (Python), step 5 in 3.80.5.

ADR-0056 says where code goes and keeps files and functions small; 5 files
are still in `scripts/file-size-baseline.txt`, one of them Python (day1's
`application/rollouts.py`). The review found the larger
risk elsewhere: one rule written five times, with two meanings (step 1
found seven copies in all, and a third, deliberate meaning in day2). So the
sequence starts with the shared rules, then moves the code the baseline
lists, biggest and most edited first.

How every step is done:

- **Behaviour stays**, unless a copy was wrong: then the commit says so
  (`fix(...)`), has a regression test, and the upgrade index a row.
- **Readability too** (the user): a moved function also gets clearer and
  shorter, in a commit apart from the mechanical move.
- **The baseline only shrinks**: each split lowers or removes its file's
  line, and no exemption is added (ADR-0056).
- **Unit tests come with each split**: a pure helper or model moved out of
  a page gets its own `*.test.ts` or `test_*.py`.

## The steps

| Step | What | Status |
|---|---|---|
| 1 | One version helper in core and one in the web | **Done** 2026-11-24 (3.58.1) |
| 2 | The create page into `components/`; one home per external system in day1; day2's three biggest services split | **Done**: day1's part 2026-11-24, day2's and the create page 2026-12-06 |
| 3 | The other big pages into `components/`; the composition root into `composition/` | **Done**: the pages 2026-12-06, the composition root 2026-12-08 |
| 4 | Typed `day2Api` calls and a `useCatalog` hook; the files near their limit split; ports by area | **Done** 2026-12-11: the web part (3.80.3), the Python half (3.80.4) |
| 5 | The web's `types/` and `lib/` layout; one `useListState` hook | **Done** 2026-12-11 (3.80.5) |

### 1. The version helper (done, 3.58.1)

Stripping the architecture from an OpenShift release tag
(`4.16.27-x86_64` → `4.16.27`) and checking a `mastertag`'s shape were
written in seven places:

| Where | What it did | Now |
|---|---|---|
| day1 `domain/openshift_versions.py` (`bare_release`) | removed `-x86_64` only | `without_arch` |
| day1 `domain/upgrades.py` (`_bare`) | removed `-x86_64` only | `without_arch` |
| day1 `domain/quick_links.py` (an MCE card) | cut the hub's version at its first `-`: a prerelease lost its name | `without_arch` |
| web `clusters/new/page.tsx` (`offeredRelease`) | removed `-x86_64` only | `lib/release-tags.ts` |
| web `specs/flavor-editor/preview-plan.ts` (`previewRelease`) | removed `-x86_64` only | `offeredRelease` |
| day1 `domain/cluster_file.py` (`mastertag`) | `X.Y.Z(-[a-z0-9_]+)?`: refused a prerelease | `is_release_tag` |
| day2 `domain/versions.py` (`mastertag_problem`) | `X.Y.Z(-\S+)?`: passed tags no image has | `is_release_tag` |

The rules, in `wingman_core.domain.release_tags` and `apps/web/lib/release-tags.ts`:

- **The release a tag names** (`without_arch`, `withoutArch`): a last part
  that is an architecture OpenShift publishes (`x86_64`, `aarch64`,
  `ppc64le`, `s390x`, `multi`) comes off; a prerelease stays
  (`4.16.0-rc.1-x86_64` is `4.16.0-rc.1`), and so does any other suffix.
- **A release tag** (`is_release_tag`) is what the hostedclusters-setup
  chart renders into a release image (`hc.releaseTag`: a bare `X.Y.Z` gets
  `-x86_64`, any other tag is the image's tag as written): `X.Y.Z`, then
  optionally `-` and lower-case letters, digits, `_`, `.` and `-`, at most
  128 characters.

day2's OCP version is a third rule, and stays apart on purpose: the day2
platform keys its `ocp-versions/<v>/` pins and the `day2.gitops/ocp-version`
label by what comes before a tag's first `-` (`splitList "-" | first`), so a
prerelease is its `X.Y.Z` there. `wingman_day2.domain.versions.ocp_version`
is now its only copy (the upgrade check and its route split the tag again
themselves), and an oracle scenario renders a prerelease to keep it equal
to the platform. ADR-0023 and ADR-0034 are amended.

### 2. The create page, one home per system, day2's big services

- `app/(app)/clusters/new/page.tsx` (1,815 lines, the largest file) and
  `clusters/new/flavor-form.ts` (482) move into
  `components/clusters/create/`: a file per section and dialog, the form's
  state in `use-create-cluster.ts`, its pure logic in `model.ts` with unit
  tests; the route file only reads params and renders it (ADR-0056 web
  rules 1, 3 and 4). **Done** 2026-12-06: the route renders `CreateCluster`
  (`create-cluster.tsx`, the steps and the actions). Step 1 is
  `spec-step.tsx`; step 2 is `cluster-details.tsx` (site and env, with
  `version-field.tsx`, `placement-field.tsx` and `name-field.tsx`),
  `configuration-section.tsx` (the template's inputs, `owner-input.tsx`),
  `addons-section.tsx` (`override-field.tsx`) and `form-problems.tsx`; the
  review dialog is `create-review.tsx`. `use-create-cluster.ts` composes a
  hook per part: `use-cluster-where.ts` (site, env, version, the admin's
  MCE choice), `use-cluster-form.ts`, `use-mce-placement.ts`,
  `use-cluster-name.ts`, `use-addon-overrides.ts` and `use-create-submit.ts`.
  The pure logic is `model.ts` (the failures, the review's checks, the
  overrides), beside `flavor-form.ts`, `form-values.ts`, `naming.ts` and
  `use-node-types.ts`, moved as they were; each pure module has its
  `*.test.ts`. The page's baseline line and its size exemption are gone.
- Alongside, in day1: one home per external system, `infrastructure/<system>/`
  (ADR-0056 Python rule 3). **Done** 2026-11-24, below.
- day2's `application/changes.py` (895), `authoring.py` (852) and
  `plan_writer.py` (776) split by use case (ADR-0056 Python rule 2).
  Begun 2026-12-04: Edit add-on moved to `team_default.py` and the pin
  planning to `pin_plans.py`, shared by the pin MRs and Edit add-on's
  (`authoring.py` 674). **Done** 2026-12-06, two packages with a module
  per use case:
  - `application/changes/`: `service.ChangeService` (what the API calls);
    `install`, `mces` (deploy on specific MCEs), `update` and `remove`;
    `plan` (ChangePlan, ChangeResult, the checks every change passes) and
    `opening` (its MR, and `open_team_mr`).
  - `application/authoring/`: `service.AuthoringService`; `reads`,
    `create`, `fleet_default` and `adoption`; `plan` (what an authoring MR
    records), `writer.PlanWriter` and `describe` (its description), which
    Edit add-on, the pins and a destination's values write through too.

  Each `__init__.py` is the area's docstring only, and an importer names
  the module that defines what it imports: `AuthoringService.create` uses
  `pin_plans`, which builds on the writer, so a package that re-exported
  its service would import itself half-way. A commit apart made the moved
  code read as its steps (`install_on_mces`'s complexity exemption went),
  and the helpers moved out have tests under
  `tests/unit/application/{changes,authoring}/`. The three baseline
  entries are gone. Behaviour stayed: every commit and merge request on
  the fake GitLab, every API answer, every day2 error and every authoring
  plan across day2's suite are the same before and after (only the
  metrics' timings differ, as between two runs), and the oracle tests
  pass unchanged.

#### day1's infrastructure, one home per system (done 2026-11-24)

The move was mechanical (`git mv`, so each file's history follows), and a
commit apart then made the moved code clearer. Every module under
`apps/day1-service/src/wingman_day1/infrastructure/` now:

| Was | Now |
|---|---|
| `workflows_api.py` | `workflows/uninstall.py` (the uninstall workflow) |
| `provision_workflow.py`, `upgrade_workflow.py`, `scale_workflow.py`, `add_server_workflow.py` | `workflows/provision.py`, `upgrade.py`, `scale.py`, `add_server.py` |
| `upgrade_payloads.py`, `scale_payloads.py`; add-server's readers | `workflows/upgrade_parse.py`, `scale_parse.py`, `add_server_parse.py` |
| `cached_workflows.py` | `workflows/cached.py` |
| copied into each workflow adapter | `workflows/orchestrator.py` (a start's answers, the run read and list, the orchestrator's words) and `workflows/parse.py` (the lenient readers, the run list) |
| `hub_api.py`, `hub_objects.py`, `cached_hub.py`, `mce_access.py` | `hub/adapter.py`, `parse.py`, `cached.py`, `access.py` |
| `day2_client.py` (its readers too), `cached_day2.py` | `day2/adapter.py` and `parse.py`, `day2/cached.py` |
| `fake_<name>.py` (all 12) | `fakes/<name>.py`; `fake_mce.py` (536 lines, in the baseline) is `fakes/mce.py` and `fakes/mce_objects.py` |

Their tests moved the same way, to `tests/unit/infrastructure/<system>/`
(`test_hub_api.py` is `hub/test_adapter.py`, `test_workflows_api.py`
`workflows/test_uninstall.py`, `test_fake_mce.py` `fakes/test_mce.py`); the
ADRs' Verification sections keep the names they were verified under.

- **The orchestrator's** sub-package is a module per workflow, not one
  `adapter.py`: five adapters behind five ports, with their readers, would be
  one file of over 1,500 lines, and a sub-package each a folder of two files.
- **A layers contract** in `[tool.importlinter]` keeps the systems' three
  sub-packages from importing each other, and the real adapters from
  importing `fakes/`, which may reuse a system's parser.
- **Behaviour stayed**: origin/main's adapters and the new ones gave the
  same result, or the same error type and message, for 3,843 scripted
  answers (each workflow and day2 call against every status, body and
  transport error), and the fake MCE holds the same objects for the
  fixture under both cluster-name conventions.

### 3. The other big pages, the composition root

- `app/(app)/specs/[name]/page.tsx` (666), `approvals/[id]/page.tsx` (626)
  and `addons/page.tsx` (541) move into `components/`, as step 2 does.
  **Done** 2026-12-06: each route only reads its parameter and renders
  `components/specs/detail/` (a flavor's page), `components/approvals/detail/`
  (a merge request's) or `components/addons/catalog/` (the add-on catalog),
  a file per tab, section and dialog, the state in its `use-*.ts`, the pure
  logic in a `model.ts` with unit tests. Each page moved as it was, then a
  commit apart made it clearer; the three baseline lines and their size
  exemptions are gone.
- day1's composition root (`main.py`, 526) becomes a `composition/` package
  (ADR-0056 Python rule 4), and its context's fields stop being `Optional`:
  an adapter that is off is a null adapter, not `None` that every caller
  checks. **Done** 2026-12-08, below.

#### day1's composition root (done 2026-12-08)

`main.py` is only the app entry (`uvicorn wingman_day1.main:app`, the image's
command and the tests' import); the wiring is the package
`wingman_day1/composition/`. The whole files moved with `git mv`; a commit
apart then made the moved code clearer, and two more made nothing `None`
that a route or a use case checks.

| Was (lines) | Now (lines) |
|---|---|
| `main.py` (518, in the baseline) | `main.py` (26): the app entry; `composition/app.py` (117): `create_app`; `context.py` (283): `build_context`, a helper per part (the repos, the flavors' catalog, the logins); `adapters.py` (208): `Adapters`, `build_adapters`, a helper per system |
| `platform_adapters.py` (149) | `composition/platform_adapters.py` (96): provision, uninstall, server-scan and the fake fleet; `composition/upgrades.py` (70): upgrades' workflow and use case, as `scale.py` has Scale's |
| `compose_hubs.py` (98), `compose_inventory.py` (107), `compose_kv.py` (32), `compose_scale.py` (74), `compose_quick_links.py` (41), `compose_platforms.py` (26) | `composition/hubs.py` (107), `inventory.py` (110), `kv.py` (40), `scale.py` (79), `quick_links.py` (41), `platform_links.py` (26) |
| `Close` written three times | `composition/closers.py` (8) |
| `api/deps.py` (255): twelve `None` checks, each with its 501's text | `api/deps.py` (196): `Off`, and one guard, `on()` |

An integration's `compose.py` stays in its integration (ADR-0001's
2026-11-17 amendment), part of the root as before. Import-linter: no layer
imports `composition` or `main`, a layers contract keeps `app` over
`context` over `adapters` over each part's wiring (which import none of
each other) over `closers`, and the root never imports `main`.

**Nothing in the context is `None`.** Each of its fields is a use case,
built always (placement, Quick Links, the KV create, node types), or, for a
feature a deployment can turn off, the use case or `Off(why)`: live status
and the Nodes tab (no MCE hub), upgrades, Scale, the excluded Agent labels,
Inventory Management and a KV cluster's VMs (no server-scan), and the
delete-cluster workflow, which does not exist yet (ADR-0033). The
composition root, which turns the feature off, says why, in the words the
routes answered before; the route's dependency is `on(context.<field>)`,
which answers 501 `FEATURE_DISABLED` before the route reads the request, as
the `None` check did (an anonymous call to a Scale route is still a 501, not
a 401). The webhook's secret and segments-manager's UI address are strings,
empty when unset.

**Null adapters where the absence is only an answer.** Without OpenShift
OAuth, `Adapters.identity` is `NullIdentityProvider`
(`infrastructure/null.py`): no OAuth redirect, and every OAuth login refused
with the words the login answered before; `AuthService` no longer checks.
The delete-cluster workflow left `Adapters`: no adapter ever filled it.

**What stays `None`, and why.** In `Adapters`, an absent MCE hub,
server-scan, segments-manager, the uninstall and add-server workflows and
day2's installs change what the use cases read, not only what they answer:
placement reads Git and server-scan and says `live_reads: false` without a
hub, the Nodes tab lists nodes and says why uninstall is not offered,
Inventory Management reads InfraEnvs from the cluster files, a cluster's
network is the file's alone, sync and rollouts say day2 was not asked. A
null adapter there would have to tell each use case it is absent, which is
`None` by another name. The upgrade and update-nodepool workflows are `None`
when their switch is off, and the composition root reads that to make the
use case `Off`.

**Behaviour stayed.** Before any of it, `tests/api/test_features_off_api.py`
recorded main's answers with every feature off (each route as anonymous,
viewer and admin, a missing cluster and an empty body: the 501s and their
problem bodies, the 404 webhook, the login without OAuth, the reads that fall
back to the day1 repo), and it passes after every commit. A sweep of all 84
routes as anonymous, viewer and admin in nine feature configurations (all
off, the conftest's, no orchestrator, all on, the fake fleet built by
`build_adapters`, ...) gave main's 2,268 answers after each commit; it found
the one `None` check the move missed (the clusters list's upgrade hints,
now `test_with_upgrades_off_no_cluster_offers_one`).

### 4. Typed day2 calls, `useCatalog`, files near their limit

- `lib/day2.ts` gets typed calls (`day2Api.<area>.<call>`, as
  `lib/api/day1/` has since 3.18.5), and a `useCatalog` hook replaces the six
  copies of the catalog query (the clusters list, a cluster's page and its
  add-ons, the create page, the Addons page, the flavor editor's add-ons).
- The files a few lines under 500 split before the next feature pushes them
  over; the ports split by area.
- **Done** 2026-12-11, below: the web part, then the Python half.

#### The web's day2 calls, the catalog query, the files near their limit (done 2026-12-11)

**Typed day2 calls.** `lib/day2.ts`'s `day2Api` was paths only: 22 files
built a path with it, the pages called `api.get`/`post`/`put`/`del`
themselves and chose the response type, and an authoring dialog took an
HTTP method and a URL builder. The
calls are now `lib/api/day2/`, in `lib/api/day1/`'s shape (ADR-0056's
2026-12-11 amendment):

| Was | Now |
|---|---|
| `lib/day2.ts` (420): `day2Api` (paths), `day2Keys` (flat), `DAY2_TEAM_REPO_READS`, and day2's helpers | `lib/day2.ts` (325): the helpers only (addressing, the pages' links, roles, findings, problems, team access, sync); `lib/api/day2/index.ts` (31): `day2Api` by area; `catalog.ts` (28: the catalog, a chart's values, teams, GitLab's info, lints), `destinations.ts` (59: a destination, its charts, history, upgrade check, previews, installs), `addons.ts` (22: a team's add-ons, one add-on, its template, the fleet defaults), `authoring.ts` (89: the writes previewed first); `keys.ts` (61): `day2Keys` by the same areas, and `DAY2_TEAM_REPO_READS` |
| A page's `api.post(day2Api.chart(...), body)` | `day2Api.destinations.install(id, team, chart, body)`: the response typed, the body checked |
| `useAuthoringWrite({ method, url: (dryRun) => ... })` | `useAuthoringWrite({ call: day2Api.authoring.editAddon(team, chart) })`: a `DryRunWrite` (`preview` with `?dry_run=true`, `open`), typed by its body, so a dialog's body is checked against its route |
| The charts page's inline key `[...day2Keys.destinations, "one", key, mce ?? ""]` | `day2Keys.destinations.one(key, mce)`, the same value |
| A cluster's day2 history read untyped (`api.get(...)`) | `HistoryEntry[]`, mirroring day2's `HistoryEntryOut` |

Every key keeps its value (`keys.test.ts` holds each to the literal it
replaced, and `lib/approval-changes.test.ts` expects the same reads
refreshed), and every call its method, path and body (`calls.test.ts`;
before the old builders went, a throwaway comparison of the two over
1,903 requests, across ids, bare names, MCEs, encodings, versions and dry
runs, was equal). No component calls `api.*` for day2, or builds a
`/api/day2` path, any more.

**One catalog query.** The add-on catalog (`GET /api/day2/addons`) was
queried in six places, each with its own copy: the Addons page
(`use-addons-catalog.ts`), the flavor editor's add-ons
(`addons-section.tsx`), the create form (`use-addon-overrides.ts`), a
cluster's add-ons page, and the prefetches of the clusters list
(`use-cluster-prefetch.ts`) and of a cluster's page. They did not differ:
each used `day2Keys.catalog` and a two-minute `staleTime`, with no `select`
or `retry` of its own; only the create form set `enabled` (it reads the
catalog once it is on). `lib/api/day2/use-catalog.ts` is the one query:
`useCatalog({ enabled })` for a component, `catalogQuery` for a prefetch,
one cache entry for all six.

**The files near their limit.** Every web source file of 450 lines or more
outside the baseline was split, as steps 2 and 3 did: the route renders a
feature component, a file per tab, section and dialog, the state in its
`use-*.ts`, the pure logic in a `model.ts` with tests. Each moved as it
was, then a commit apart made it clearer (the confirmations' names and an
ambiguous name's candidates became tested functions). The authoring flow,
in the baseline, was split too, as the typed calls changed it.

| Was (lines) | Now (lines) |
|---|---|
| `app/(app)/clusters/[name]/page.tsx` (498) | the route (15); `components/clusters/detail/`: `cluster-page.tsx` (171), `use-cluster-page.ts` (111, its reads), `use-cluster-writes.ts` (140, the edit, modify, delete and add-on fixes), `overview-tab.tsx` (58), `file-tab.tsx` (67), `history-tab.tsx` (46) |
| `app/(app)/clusters/[name]/addons/page.tsx` (481) | the route (16); `components/addons/destination/`: `charts-page.tsx` (139), `use-destination-charts.ts` (119), `installed-section.tsx` (79), `available-section.tsx` (98), `parts.tsx` (85), `model.ts` (37) |
| `components/addons/installed-chart-card.tsx` (498) | `components/addons/installed-chart/`: `installed-chart-card.tsx` (88), `chart-header.tsx` (130), `chart-body.tsx` (121), `remove-dialog.tsx` (83), `use-installed-chart.ts` (157), `model.ts` (59: `plannedFiles`, the files an update writes) |
| `components/addons/authoring-flow.tsx` (603, in the baseline) | `components/addons/authoring/`: `plan-view.tsx` (245), `confirmations.tsx` (48), `use-authoring-write.ts` (121), `authoring-review.tsx` (75), `authoring-dialogs.tsx` (97), `model.ts` (43) |
| `components/clusters/cluster-facts.tsx` (455) | `cluster-facts.tsx` (208); `nodepools-card.tsx` (223); `nodepool-rows.ts` (96: the card's rows, and `matchPool` from `pool-nodes-inline.tsx`, 219 to 198) |
| `components/clusters/create/flavor-form.ts` (455) | `flavor-form.ts` (168: the form a flavor starts, the request); `form-paths.ts` (93); `flavor-locks.ts` (90); `problems.ts` (135: the owner checks, the flavor's problems, day1's at their fields) |

Four size exemptions (`max-lines-per-function, complexity` on the cluster
page, the charts page and the installed card; `complexity` on the
nodepools card's rows) and the authoring flow's baseline line are gone.
New tests: `lib/api/day2/{keys,calls}.test.ts`, and a `model.test.ts`
beside each new `model.ts` and `nodepool-rows.ts`; the create form's tests
moved with the code they test, their assertions unchanged.

Left as they were: `app/(app)/audit/page.tsx` (482) is mostly the Audit
list's filters and paging, which step 5's `useListState` takes over;
`e2e/fixtures/api-handlers.ts` is at the tests' 800, and no e2e file
changed. Behaviour stayed: the mocked Playwright suite and vitest pass
unchanged.

#### The Python half: ports by area, the files near their limit (done 2026-12-11)

day1's ports are a module per area, and every Python source file over 450
lines but `application/rollouts.py` is split: the baseline's Python files
and the ones a few lines under 500. Code moved as it was (`git mv` where a
module became a package, so its history follows); each importer names the
module that defines what it imports, and an `__init__.py` is its docstring
only, as in step 2. A commit apart made the moved code clearer where it was
worth it. Paths under each service's or core's package:

| Was (lines) | Now (lines) |
|---|---|
| day1 `ports/__init__.py` (475), `ports/scale.py` (33) | `ports/__init__.py` (21, the areas); `repos.py` (88): `RepoReads`; `changes.py` (28): `ClusterProvisioner`, `SpecChanges`; `rollouts.py` (46); `hub.py` (86): `HubApi`; `day2.py` (53); `workflows.py` (202): the orchestrator's six, `ScaleWorkflow` among them; `auth.py` (28); `quick_links.py` (18) |
| day1 `domain/node_pools.py` (651, in the baseline) | `node_pools.py` (290): the join, the views, the missing rows; `node_states.py` (196): a node's state and what it waits for; `node_pool_updates.py` (116): a pool's update and its problems; `free_agents.py` (62); `agent_servers.py` (52): `ServerFinder`; the two message helpers both rule modules use are `machines.py`'s `sentence` and `one_line` (176 → 186) |
| day1 `domain/template.py` (551, in the baseline) | `template.py` (394): the analysis, the reserved inputs, the render; `template_inputs.py` (168): `check_inputs`, `build_inputs` |
| day1 `domain/machine_configs.py` (540, in the baseline) | `machine_configs.py` (274): the catalogue; `nodepool_configs.py` (309): a nodepool's `configs` entries and the nodepool defaults |
| day1 `domain/quick_links.py` (521, in the baseline) | `quick_links.py` (336): the cards, the overrides, the links file; `quick_links_generated.py` (202): the generated cards and their URL patterns |
| day1 `domain/locks.py` (499) | `locks.py` (380); `lockable_inputs.py` (137): what a flavor can lock (`LOCKABLE`, the configs and tuning rules) |
| day1 `domain/placement.py` (490) | `placement.py` (232): the ranking, `place`; `placement_checks.py` (186): the four checks; `placement_admission.py` (105): a create's admission, `admit` |
| day1 `domain/cluster_file.py` (469) | `cluster_file.py` (369); `cluster_header.py` (110): the comment header, `Provenance` |
| day1 `application/placement.py` (495) | `placement.py` (351): `PlacementService`; `placement_inputs.py` (104): what a file or a flavor's preset needs; `placement_hub.py` (70): the hub reads, functions now rather than the service's methods |
| day1 `application/clusters.py` (482) | `clusters.py` (295); `cluster_create.py` (276): `ClusterCreation` (the name, the preview, the create, its provision run), which `ClusterService` builds and hands its creates to |
| day1 `application/imports.py` (459) | the package `application/imports/`: `service.py` (232, the `git mv`), `plan.py` (197): the picks, their status, the preview and the result; `describe.py` (76): the MR's words |
| day1 `application/sync.py` (473) | `sync.py` (419); its pure rules (`hardware_problems`, `mc_files_warnings`, `rolling_lines`) joined `domain/sync_effects.py` (158 → 222) |
| day1 `application/rollouts.py` (678, in the baseline) | 676: only its imports changed |
| day2 `api/v1/authoring_schemas.py` (478) | `authoring_schemas.py` (307): the router's bodies; `authoring_plan_schemas.py` (189): the plan or MR every authoring write answers, which the authoring and OCP-pin routers share |
| day2 `domain/lints.py` (468) | `lints.py` (333): the render chain's checks, `lint_team`; `app_lints.py` (154): an app's deploy config and pins, `lint_leaf`, `upgrade_check` |
| day2 `application/operators.py` (458) | the package `application/operators/`: `service.py` (331), `views.py` (167): the eight views and `destination_state` |
| core `infrastructure/gitlab/adapter.py` (665, in the baseline), `http.py` (30) | `adapter.py` (411): the port's calls and GitLab's paths; `http.py` (165): `GitLabHttp`, reads retried and writes sent once; `parse.py` (126); `errors.py` (66) |
| core `infrastructure/fake_gitlab/gitlab.py` (771, in the baseline) | `gitlab.py` (392): `InMemoryGitLab`, the projects, the accounts, seeding and the port's answers; `repository.py` (383): `ProjectRecord`, one project's files, commits, history, MRs and Git's rules; `access.py` (62): memberships and shares; `trees.py` (92) |
| core `testing/gitlab_contract.py` (716, in the baseline) | the package `testing/gitlab_contract/`: `suite.py` (43): `GitLabContract`, made of the six areas `files`, `commits`, `merge_requests`, `projects`, `snapshots` and `access` (37 to 229 each); `support.py` (64) |
| `scripts/dev/day1_live_e2e.py` (632, in the baseline) | `day1_live_e2e.py` (296): the harness and `main`; `day1_live_flows.py` (364): the walks over HTTP, with their two `PLR0915` exemptions |

- **Import-linter** keeps the new shapes: day1's ports modules import none
  of each other (an independence contract), and layers contracts order
  day1's import package (`service` over `describe` over `plan`), core's
  GitLab adapter (`adapter` over `http` over `parse | errors`), the fake
  (`gitlab` over `repository | access` over `trees`) and the contract
  suite (`suite` over its six areas over `support`).
- **The commits apart**: day2's operators read a destination in one place
  and its state by one rule (`destination_state`); an import's service
  reads as its steps; the machine-config catalogue scans its files in a
  helper, and `from_files`' complexity exemption went; the fake GitLab
  became the GitLab of its project records (`InMemoryGitLab` finds the
  project, `ProjectRecord` does the work inside it), since a move alone
  left it at 548 lines.
- **New tests** for what moved out with no test of its own:
  `test_placement_hub.py`, `test_machines.py`, `test_sync_effects.py`
  (day1) and `operators/test_views.py` (day2).
- **Left as it is**: `application/rollouts.py`; `sync.py`'s MR text, which
  would move only with one more import line in `rollouts.py`, at its
  ceiling; `template.py`'s `_Walker.expr` and its complexity exemption (a
  dispatch table is more than a move); day2's `ports.py` (98) and core's
  `ports/`, small and of one area each.

**Behaviour stayed.** Every test passes, tests changed only their imports,
and every test collected before is collected after (the count grows by the
new tests, and by `test_guards.py`'s two cases per new module). The contract
suite collects the same 99 tests (50 on the fake, 49 live). A 105-step
script over every port call and seeding helper gives the same output from
the fake GitLab before and after; `place()` and `admit()` give the same
answers for 4,000 random scenarios (one SHA-256 over 31,823 lines); day2's
OpenAPI document and its 34 operators answers (every team and operator, as
admin and viewer) are byte-identical; `destination_state` equals the old
branches in all 512 combinations; day2's and the script's moved definitions
are the same by AST, and the script's `--help` is too.

### 5. The web's `types/` and `lib/` layout, one list-state hook

- day1's types all under `types/day1/` (`inventory.ts`, `scale.ts`,
  `upgrade.ts`, `quick-links.ts` and `platforms.ts` are at the top level
  today), and `lib/` grouped by area: `lib/scale/` (`scale.ts` and the five
  `scale-*.ts`), `lib/upgrade/`.
- One `useListState` hook for the filters and paging (and Clusters' sort)
  that Approvals, Audit and Clusters each keep their own way.

**Done** 2026-12-11, below.

#### The web's layout and its list pages (done 2026-12-11)

Each move was `git mv` with only import paths changed, a commit per group;
the hook came with its tests, and each page adopted it in a commit of its
own. Approvals and the audit log then left their routes as they were, and a
commit each made them read clearer.

| Was (lines) | Now (lines) |
|---|---|
| `types/inventory.ts` (203), `scale.ts` (140), `upgrade.ts` (190), `quick-links.ts` (50), `platforms.ts` (20) | `types/day1/inventory.ts`, `scale.ts`, `upgrade.ts`, `quick-links.ts`, `platforms.ts` (the same lines), re-exported by `types/day1/index.ts` (26 → 31); `types/index.ts` 116 → 112 |
| `lib/scale.ts` (109), `scale-change.ts` (107), `scale-confirm.ts` (63), `scale-leave.ts` (77), `scale-model.ts` (174), `scale-servers.ts` (48), and four tests | `lib/scale/queries.ts`, `change.ts`, `confirm.ts`, `leave.ts`, `model.ts`, `servers.ts` (the same lines), the tests beside them |
| `lib/upgrade.ts` (134), `upgrade-dismiss.ts` (42), `fleet-upgrades.ts` (108), and two tests | `lib/upgrade/run.ts`, `dismiss.ts`, `fleet.ts` (the same lines), the tests beside them |
| Each list's own state: Approvals 4 `useState`s, Audit 5, Clusters 5 in the page and 3 in `use-list-filters.ts` | `hooks/use-list-state.ts` (22) over `lib/list-state.ts` (144, with `list-state.test.ts`) |
| `app/(app)/approvals/page.tsx` (244, a size exemption) | the route (8) renders `components/approvals/list/approvals-list.tsx` (120): `approval-row.tsx` (72), `approvals-filters.tsx` (52), `model.ts` (25, with `model.test.ts`) |
| `app/(app)/audit/page.tsx` (482, a size and a complexity exemption) | the route (8) renders `components/audit/audit-log.tsx` (108): `audit-tabs.tsx` (45), `audit-filters.tsx` (78), `audit-entries.tsx` (40), `commit-row.tsx` (61), `mr-row.tsx` (85), `row-diffs.tsx` (84), `model.ts` (40, with `model.test.ts`) |
| Two queries per list, written out in Approvals and twice in the audit log | `hooks/use-both-services.ts` (43): one list from day1 and day2, merged newest first |
| `app/(app)/clusters/page.tsx` (214), `components/clusters/list/use-list-filters.ts` (187), `model.ts` (112) | 208, 182, 125 |

- **Types.** Inventory's were imported from `@/types/inventory`, outside
  the barrel; they are re-exported like the rest and imported from
  `@/types` (ADR-0056 web rule 5).
- **`useListState`** holds a list's filters (each one's value at the start
  is Clear's), its page, its page size and, for Clusters, its sort, in one
  reducer. A filter or page size changed goes back to the first page; Clear
  sets every filter back and goes to the first page, keeping the page size
  and the sort; a new sort column sorts ascending from the first page, the
  same one flips and keeps the page. What a page keeps outside it stays
  the page's: the clusters list's site, MCE and Upgrades filters in the URL
  (`list-url.ts`, the same `?site=&mce=` and `?upgrade=`), which call
  `setPage(1)` and count in its own Clear and "filtered"; the audit log's
  tab; Clusters' grouping. Vitest runs without a DOM (no testing library,
  ADR-0003), so `lib/list-state.test.ts` tests the reducer and the object
  the page reads, each call a render; the hook only keeps them in
  `useReducer`.
- **The search rule** every list page has (blanks search nothing, else the
  lowercased words, blanks kept) is `searchQuery` and `holdsQuery`; the
  filters of Approvals and the audit log are pure functions in their
  `model.ts`, with tests.
- **The two exemptions are gone**: Approvals and the audit log moved out of
  their routes (ADR-0056 web rule 1), then into a file per part. The size
  baseline lists no file this step touched.
- **Behaviour stayed.** Vitest (511 tests, 482 before) and the mocked
  Playwright suite pass unchanged. A probe kept out of the repo drove
  Approvals (45 merge requests), the audit log (46 commits, 45 merge
  requests) and Clusters (47 clusters, upgrades on) through 62 steps:
  paging, the page size, each filter, Clear, the tabs, each sort column
  both ways, grouping, the site, MCE and Upgrades filters, a deep link with
  another query parameter. At each step it recorded the URL, the page's
  text, every button's words, class and state, and the inputs' values:
  origin/main, the branch once the three pages had adopted the hook, after
  each readability commit and at its head gave the same 62 records.

Proposed, not done (the groups are less clear-cut): `lib/` areas for the
node types and zones (`node-types.ts`, `node-type-choices.ts`,
`fleet-node-types.ts`, `zone-form.ts`, `zone-labels.ts`, `zone-supply.ts`,
`logical-pools.ts`, `nodepool-names.ts` and the `zone-label-split` test
across them, ADR-0071 and ADR-0072), the KV clusters (`kv-clusters.ts`,
`kv-vms.ts`), approvals (`approvals.ts`, `approval-changes.ts`,
`mr-toast.ts`) and add-ons (`addon-installs.ts`, `addon-transfer.ts`); and
one filter bar for Approvals and the audit log, whose search, repo pills
and Clear are the same markup, with the clusters list's `FilterPills`
(that adds `aria-pressed`, so it changes the markup).

## Waits for the user

Two visible names: "spec" or "flavor" (the code and the UI say both:
the Flavors pages, "preset by spec" on the create form), and "operators"
or "add-ons" (the UI says add-ons since 3.13.0; the API's deprecated
`/teams/{team}/operators` aliases and some code keep the old word).
Renaming them changes what people read, so the user decides first.
