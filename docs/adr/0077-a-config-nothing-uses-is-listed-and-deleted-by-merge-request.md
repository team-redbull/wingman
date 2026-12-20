# ADR-0077: A machine config or tuning profile nothing uses is listed in Infrastructure and deleted by merge request

Date: 2026-12-18
Status: Accepted (the user, 2026-12-18, after the live demo: "looks good to me, we can start merging")

## Context

The day1 repo's `mc-files/` (ADR-0027) and `tuning/` (ADR-0061) only grow.
A config written for one cluster stays after the cluster is deleted; a
config a replacement policy deprecates (ADR-0076) stays after the last
cluster swapped it; a cluster's own tuning variant, `tuning/<cluster>/`,
stays after its cluster file is gone. Nobody can tell which files are dead,
so nobody deletes them, and every picker offers them.

The user (2026-12-18): "If there is a machine config / tuning that no
cluster is using at all then we can delete it, so we need to find a place
where it can notify the administrator. I think it will be in
Infrastructure."

## Decision

**1. A Configs page in the Infrastructure workspace** (`/configs`, after
Policies, admins only like the rest of the workspace, ADR-0067) lists every
file Wingman reads as a config, in one list by kind:

- **machine configs**: the static files of `mc-files/` the catalogue
  offers (ADR-0027); `legacy/` is not listed (Wingman neither offers nor
  deletes it), nor a file the catalogue lists as a problem (a duplicate, a
  name a template captures);
- **network templates**: `mc-files/templates/nm-conf-template[-<hw>].bu`,
  one per hardware type;
- **tuning profiles**: `tuning/<name>.yaml`, and each cluster's variant
  `tuning/<cluster>/<name>.yaml` (ADR-0061); a file that does not parse is
  not listed.

A cluster's own network config, `nm-conf-<clusterName>-<hw>`, is no file in
the repo: the CI renders it from its hardware type's template into the
cluster file's `mcConfigMap` (ADR-0027), so it goes with the cluster file.

Each row says who uses the file (**Used by** N clusters, M flavors, each
linked, opened for the rest), or a tag: **Unused**, or **Left by a deleted
cluster** for a tuning variant whose cluster has no file. A filter shows
the unused ones only. Each row shows when its file last changed (the
file's own `last_change`, ADR-0035), so a config added last week that no
cluster uses yet is not taken for a dead one.

**2. What counts as used** is one pure function
(`wingman_day1.domain.config_usage`), and it errs on the side of used. A
file is used when any of these names it:

- **a cluster file on main**, in every site and MCE, tenants' and KV
  clusters alike: its NodePools' `configs` and `tuningConfig`, and the
  file's `mcFiles` when it lists one (the CI renders only those). A
  network config name counts for the template the CI renders it from
  (the longest `-<hw>` suffix, plain `nm-conf` for the generic one). A
  profile name counts for the shared profile *and* the cluster's own
  variant, even where the variant shadows the shared one. A file that
  does not parse is read as words: any word of it that is a config's name
  counts.
- **a flavor**: its latest version and every older version a cluster's
  header still names (ADR-0044's `at_version`), their nodepools' `configs`
  (`{name: nm-conf, hardware: <hw>}` counts for that template) and
  `tuning_config`. A flavor that does not parse is read as words.
- **an open merge request** in the day1 or the specs project, whoever
  opened it (the provision-cluster workflow's too): any word on a line it
  adds to a cluster file, a flavor, the nodepool defaults or a policy.
- **a replacement policy's `to`** (ADR-0076): its machine config, or its
  `toHardware` template. A `from` is no use.
- **the nodepool defaults** (`nodepool-defaults.yaml`, ADR-0027): what the
  create form and the flavor editor give a new nodepool is never unused.

A tuning variant whose cluster has no file on main nor in an open merge
request, by the chart's `clusterName` (the file's stem without
`DAY1_CLUSTER_NAME_STRIP_PREFIX`, or its explicit `clusterName`,
ADR-0015), and that nothing else names, is **left by a deleted cluster**.

**3. Delete opens a merge request; nothing is ever deleted by itself.**
Delete, on an unused row, opens `[Wingman/Day1] Delete config <path>` (a
new `config` resource type, ADR-0007) that removes the one file, guarded
by the commit the list was read at (ADR-0006, ADR-0035), and another admin
approves it in Approvals. Day1 checks again when it opens it, with the
merge-request lists read anew: something that uses the file now refuses
it, `409 CONFIG_IN_USE` (a new problem code, ADR-0004) with what uses it
in `details.problems`. A file an open merge request already deletes shows
that merge request instead of Delete, and a second one is refused (`409`).

**4. A replacement that is done.** When nothing uses a replacement
policy's `from` any more (the rule of point 2), the Policies page marks it
**done** and offers **Retire**: one merge request, `[Wingman/Day1] Delete
policy <name>`, that removes the `from` files still in the repo and the
policy file together, checked again like a delete.

**5. The notice.** The Infrastructure overview gets an **Attention** card:
one line per thing that wants an admin, each linking where it is fixed:
"N unused configs" (the Configs page, unused only), the clusters and MCEs
over a limit, the replacements done and the overdue ones (ADR-0076's
Policies page). It is a list, so later items join it. The Configs entry
of the sidebar carries the unused count.

## Alternatives rejected

- **Delete unused files automatically**: a config may be about to be used
  (a flavor being written, a cluster on its way); a person decides, and
  another approves.
- **Count only the cluster files**: a flavor or the nodepool defaults
  would then name a deleted file, and the next create or sync would fail
  in the CI.
- **Read every open merge request's files at its head**: one read per file
  per merge request, on every list. Its added lines are already in the
  diff Wingman keeps per head (ADR-0011), and a word that is a config's
  name is enough to keep it.
- **A notice by mail or chat**: Wingman sends none today; the Infrastructure
  overview is where an admin looks.

## Consequences

- Day1 reads nothing new: the catalogues, the cluster files, the flavors
  (older versions from history, kept for good once found), the defaults,
  the policies and the open merge requests' diffs, all through the cached
  reads (ADR-0011); each file's last change once per file and change of
  it (ADR-0041), 16 at a time.
- A config written by hand under a name the CI resolves only by a path
  Wingman does not offer (`legacy/`) is never listed, so never deleted
  here.
- The words rule keeps a file a broken cluster file or an open merge
  request mentions in passing, a comment included: it may keep a dead file
  listed as used, never the reverse.

## Verification

- `apps/day1-service/tests/unit/domain/test_config_usage.py`: every rule
  of point 2 (a cluster's configs, `mcFiles`, a network name by its
  template, a profile and the cluster's variant, a flavor's hardware
  input, a policy's `to` and not its `from`, the defaults, words of a
  broken file or an added line), a variant left by a deleted cluster,
  and the states.
- `apps/day1-service/tests/api/test_configs_api.py`: the fixture's
  configs with what uses each (a cluster, an older flavor version, an
  open MR, a policy, the defaults), unused and left-behind rows, the last
  change; a delete as a day1 MR another admin approves, refused when a
  new MR names the file (`CONFIG_IN_USE`), when the file moved since the
  read, when an MR already deletes it, and for a path that is no config;
  a viewer refused.
- `apps/day1-service/tests/api/test_policy_retire_api.py`: a done
  replacement with the files it retires, its MR deleting the old config
  and the policy, and a replacement not done refused.
- `apps/web/lib/configs.test.ts`: the filters, the used-by summary and
  the attention items.
- `apps/web/e2e/tests/configs.spec.ts`: the page in Infrastructure's
  sidebar with its count, the rows and their tags, Unused only, a row's
  Used by, Delete as an MR, the refusal, and the overview's Attention
  card; `apps/web/e2e/tests/policies.spec.ts`: a done replacement and
  Retire.

## Notes from the build (2026-12-18)

What the build decided where the decision above left it open.

- **The API.** `GET /api/day1/configs` lists each file with its `kind`,
  `path`, `state` (`used`, `unused`, `orphaned`), `used_by`,
  `replaced_by`, `deleting` and `last_change`, and the commit the list was
  read at; `DELETE /api/day1/configs?path=&last_commit_id=` names the file
  by its path, which the MR's title and footer carry too
  (`config/<path>`). A policy's answer carries its `retirement` (`done`,
  the `from` files still in the repo); `POST /api/day1/policies/{name}/retire`
  opens its MR. Every route is an admin's, reads included.
- **Erring on the side of used**, three choices: the nodepool defaults'
  plain `nm-conf` (its hardware left to the nodepool) keeps the generic
  template; a cluster's profile name keeps the shared profile even where
  the cluster's own variant shadows it; a cluster is known by its file's
  stem as well as by the chart's `clusterName`, so a variant under either
  name is not left behind.
- **Open merge requests**: every open MR of the day1 and the specs
  project, whoever opened it, up to 1,000 each (the provision-cluster
  workflow's list already reads that many), by the words of the lines it
  adds to a cluster file, a flavor, the nodepool defaults or a policy. An
  MR that deletes a listed file marks the row `deleting` instead of
  offering Delete; a second delete or retirement of it is `409`.
- **The second check** reads the merge-request lists anew; the files are
  the cached snapshot of the repo (ADR-0035), which follows the branch
  head within the cache TTL, and the delete itself is guarded by GitLab
  per file.
- **What is not listed**: `legacy/` (`mc-files/legacy/`, and `tuning/legacy/` since ADR-0061's 2026-12-20 amendment), a file a catalogue lists as a problem
  (a duplicate, a name a template captures, a tuning file that does not
  parse). A flavor version a cluster names that history no longer holds
  is not read; the cluster's own file still counts.
- **The notice** counts what wants an admin: the configs nothing uses and
  no open MR deletes yet (the Unused filter lists both). No metric is
  added.

## Amendment (2026-12-18): New machine config, whose Butane uses `{OPENSHIFT_VERSION}`

The user, after trying the demo: "add a way to create machine config with
the /configs page and make it must use {OPENSHIFT_VERSION} inside the
butane".

- **New machine config**, on the Configs page, is a short form: a name and
  its Butane, which starts as a worker MachineConfig (`variant: openshift`,
  `version: {OPENSHIFT_VERSION}`, `metadata.name: 99-<name>`, the worker
  role label) and follows the name until it is edited. Day1 checks it as it
  is typed (`POST /api/day1/configs/preview`, which writes nothing) and the
  form marks each rule kept or broken. Tuning profiles and editing an
  existing config are not part of it.
- **The rules** are one pure function (`domain/new_machine_config.py`):
  the Butane reads as one YAML mapping once `{OPENSHIFT_VERSION}` is filled
  in, its `variant` is `openshift`, it has a `metadata.name`, and its
  top-level `version` is exactly `{OPENSHIFT_VERSION}` (quoted or not): the
  platform CI fills it with each cluster's OpenShift version, so the config
  follows the version of every cluster that names it. The name is a config
  name the CI resolves to this file (ADR-0027): not `nm-conf`, not ending in
  a hardware type's `-<hw>`, and not a name `mc-files/` already has in any
  folder (`legacy/` included) or an open merge request already adds.
- **Save** opens `[Wingman/Day1] Create config mc-files/<name>.bu` (the
  `config` resource of the delete, with the `Create` verb, ADR-0007) that
  adds the one file; another admin approves it. Day1 checks every rule again
  (`422` listing each, in plain words) and refuses a name taken meanwhile
  (`409`); GitLab refuses the commit of a file that exists by then
  (ADR-0006). A review edit of the new file in Approvals keeps the same
  Butane rules.
- Merged, the config is listed like any other, Unused until something names
  it, and its last change says who added it, when.

Verification: `apps/day1-service/tests/unit/domain/test_new_machine_config.py`
(each rule, a version that is a number, a quoted placeholder, text that is
not YAML, any text checked without raising, the names the CI resolves
elsewhere or already has), `apps/day1-service/tests/api/test_config_create_api.py`
(the preview, the MR another admin approves and the config then listed, a
name taken by an open MR or by the merged file, a `422` listing each rule, a
review edit, a viewer refused), `apps/web/lib/new-config.test.ts` and
`apps/web/e2e/tests/configs.spec.ts` (the starter, the refusal of a numeric
version, the MR, a taken name).
