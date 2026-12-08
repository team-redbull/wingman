# Code organisation, in five steps

**Status:** decided 2026-11-24 (the user's sequence, from a read-only review
of main at 3.58.0). Step 1 is done (3.58.1); the others are planned, one or
more refactor PRs each, in this order.

ADR-0056 says where code goes and keeps files and functions small; 15 files
are still in `scripts/file-size-baseline.txt`. The review found the larger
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
| 3 | The other big pages into `components/`; the composition root into `composition/` | The pages' part **done** 2026-12-06; the composition root planned |
| 4 | Typed `day2Api` calls and a `useCatalog` hook; the files near their limit split; ports by area | Planned |
| 5 | The web's `types/` and `lib/` layout; one `useListState` hook | Planned |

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
  exemptions are gone. The composition root (next bullet) is another PR's.
- day1's composition root (`main.py`, 526) becomes a `composition/` package
  (ADR-0056 Python rule 4), and its context's fields stop being `Optional`:
  an adapter that is off is a null adapter, not `None` that every caller
  checks.

### 4. Typed day2 calls, `useCatalog`, files near their limit

- `lib/day2.ts` gets typed calls (`day2Api.<area>.<call>`, as
  `lib/api/day1/` has since 3.18.5), and a `useCatalog` hook replaces the six
  copies of the catalog query (the clusters list, a cluster's page and its
  add-ons, the create page, the Addons page, the flavor editor's add-ons).
- The files a few lines under 500 split before the next feature pushes them
  over; the ports split by area.

### 5. The web's `types/` and `lib/` layout, one list-state hook

- day1's types all under `types/day1/` (`inventory.ts`, `scale.ts`,
  `upgrade.ts`, `quick-links.ts` and `platforms.ts` are at the top level
  today), and `lib/` grouped by area: `lib/scale/` (`scale.ts` and the five
  `scale-*.ts`), `lib/upgrade/`.
- One `useListState` hook for the filters and paging (and Clusters' sort)
  that Approvals, Audit and Clusters each keep their own way.

## Waits for the user

Two visible names: "spec" or "flavor" (the code and the UI say both:
the Flavors pages, "preset by spec" on the create form), and "operators"
or "add-ons" (the UI says add-ons since 3.13.0; the API's deprecated
`/teams/{team}/operators` aliases and some code keep the old word).
Renaming them changes what people read, so the user decides first.
