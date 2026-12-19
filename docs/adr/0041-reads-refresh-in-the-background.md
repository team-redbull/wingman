# ADR-0041: Reads refresh in the background, a merge costs what it changed, and a new replica warms itself

Date: 2026-11-12
Status: Accepted; amended 2026-11-13 (day2's chart repo lookups were missed: they too answer stale while one read refreshes them), 2026-12-11 (day2 reads again what every page starts from every 45 s, while someone used it in the last 30 minutes; a chart repo's project and versions may be answered up to 10 minutes old) and 2026-12-19 (live status finds every cluster in one listing of the day1 tree, and reads the HostedCluster's name without the file's history)

## Context

The user reported very slow loading in production, as if the cache were per
user. The server caches were never per user: GitLab is read with the
service's token, and no cache key names a user. What is per user is the
browser's own cache (`wingman-query-cache` in localStorage). Every person
and browser starts empty, it ends after 10 minutes, and a new build drops it.
So each person meets the server's cold cost themselves. That cost, measured
with `scripts/dev/bench_day1_reads.py` on 314 clusters at 0.2 s per GitLab
call:

| Case | Cluster list | Why |
|---|---|---|
| The first load after any merge to the day1 repo | 6.74 s, 327 calls | `last_change` ("changed by, at") looked up every cluster's history again when the branch moved (ADR-0035 named this and left it) |
| The first load on a new pod (deploy, restart, every replica) | 6.75 s, 327 calls | the same lookups, plus the archive |
| The first load after each TTL (30 s day1, 15 s day2) | 0.48 s | the branch-head check (and the project) ran inline |
| 20 people at once after a merge | 8.31 s | single-flight held the calls to one set; the wait is the lookups, then CPU |
| 20 open pages asking for live status | 12,000 MCE calls | live status read the hub uncached, per request |

A warm list costs 0.05 s, three quarters of it parsing every cluster file's
YAML again on each request. Pods run one uvicorn worker with half a CPU, so
that parse queues requests behind each other. The JSON went out uncompressed:
188 KiB for 314 clusters.

## Decision

- **A read may be answered stale while one fetch refreshes it**
  (`TtlCache.get_or_fetch(..., stale=)`, `wingman_core.infrastructure.cache`).
  - Past its TTL, a value is still answered for `stale` more seconds while
    one background fetch replaces it.
  - No value older than a minute (`MAX_AGE`, ADR-0011's bound) is ever
    answered. `stale_for(ttl)` is that minute less the TTL.
  - A refresh that fails keeps the old value until its time is over; then a
    read fetches inline and reports the error itself (ADR-0004).
  - A write's invalidation removes the value and lets go of any fetch of it
    already running: nothing a write made stale is answered, and a read
    after the write never joins a fetch that started before it (one did,
    while a background refresh ran; found in review).
  - It is used for each repository's branch head (`RepoSnapshots.head`, so
    day1 and day2), day1's projects, and day2's team list and day1 project.
    MR lists, approvals and the hub keep plain TTLs.
- **A moved head's files are fetched by the background check.** It starts
  the new archive download, so the next reader does not wait for it.
- **A merge costs a history lookup only for the files it changed.**
  - When the branch moves, a file whose bytes are the same at both heads
    keeps the last change it had (`CachedRepository.last_change`,
    `snapshots.unchanged`).
  - A file read file by file (no archive) is "unknown", never "the same", and
    is looked up again.
- **A new replica warms itself** (`wingman_core.infrastructure.warm_up`).
  - At start-up, in the background, day1 reads the cluster list (with every
    last change) and the flavors; day2 reads each team repo and its day1
    index.
  - Readiness does not wait for it: a request that arrives meanwhile joins
    the same fetches. A failure is logged; the first real read retries it.
- **A cluster file is parsed once per distinct text**
  (`ClusterService._parse`, at most 4,096 kept). The parsed values are
  never changed after, so requests share them.
- **Live status reads the hub through the same 10 s cache as the nodes view**
  (`CachedHubApi`, one instance for both; ADR-0038 had it read directly), so
  many open pages are one read of each HostedCluster and NodePool list.
- **nginx compresses JSON, JavaScript, CSS and SVG** (`gzip`, level 5, above
  1 KiB), never `text/event-stream`.

## Alternatives rejected

- **A shared cache across replicas (Redis).** It is a new stateful service in
  a disconnected install. After this ADR, a replica's share of a merge is one
  head check, one archive and one history lookup per changed file. The
  default is one replica per service. See `docs/ideas/shared-cache.md`.
- **A background loop that keeps every head fresh.** It costs GitLab calls
  when nobody is looking (every team repo every 15 s). A stale answer while
  people use the page, and an inline check after a quiet minute, cost
  nothing extra.
- **A longer TTL.** It would make every answer older, not just the one that
  arrives while a refresh runs. ADR-0011 keeps the minute.
- **PyYAML's C loader.** Its error messages and edge cases differ, and those
  messages are shown to people; caching the parse removes the repeat
  entirely.
- **A cap on live status's concurrency.** It made one person's list slower
  (7.5 s at 16). Each MCE's httpx client already holds at most 100
  connections, and the cache removes the repeats.

## Consequences

- **Measured, same harness and data as the context (314 clusters, 0.2 s per
  GitLab call):**

  | Case | Before | After |
  |---|---|---|
  | The first load after a merge | 6.74 s, 327 calls | 0.01 s (an answer at most a minute old), then 0.22 s with 1 call |
  | 20 people at once after a merge | 8.31 s | 0.20 s, then 0.30 s |
  | The first load after the TTL | 0.48 s | 0.01 s |
  | The first load on a new pod | 6.75 s | paid by the warm-up as the pod starts |
  | 20 open pages, live status | 12,000 MCE calls, 7.31 s | 600 calls, 5.91 s |
  | Ten warm lists, CPU | 1.32 s | 0.53 s |
  | The list on the wire | 188 KiB | 6 KiB gzipped (the test clusters are copies; real files compress less) |

- **Staleness is unchanged in kind and bounded the same:** at most a minute,
  and a person's own write is seen at once. After someone else merges, one
  more page can show the previous commit while the refresh runs.
- **"Changed by, at" can name an older commit** when a file changed and
  changed back between two head checks. It is shown, never used as a write
  guard (writes use `changed_since`, ADR-0035).
- **The previous head's archive is held** until the next move, for the
  comparison: at most one more day1 archive in memory.
- **Live status is at most 10 s old** (its stream polls every 30 s by
  default).

## Verification

- `packages/wingman-core/tests/unit/infrastructure/test_cache.py`: a stale
  value is answered while one fetch refreshes it; past its time it is fetched
  inline; a failed refresh keeps it until then; an invalidated value is
  never answered stale; a refresh across an invalidation is not kept; a read
  after an invalidation never joins a fetch from before it; the minute's
  bound.
- `test_snapshots.py`: past the TTL the known head answers while one check
  runs; a head older than a minute is checked first.
- `test_warm_up.py` (core, day1, day2): it runs in the background, logs a
  failure, is cancelled on shutdown; day1's first list after it makes no
  history lookup; day2 reads each team repo and the day1 repo once.
- day1 `test_repositories.py`: a branch move looks up the last change only
  of the files it changed.
- day1 `test_status_api.py`: five open pages share one read of the hub.
- `scripts/dev/bench_day1_reads.py --clusters 300 --latency 0.2`: the
  numbers above.
- `docs/ops/performance.md`: how to see the same in a deployment.

## Amendment (2026-11-13): the chart repo lookups

The decision missed day2's chart repo lookups (`GitLabChartRepository`:
`resolve`, `branches`, `values`). They kept a plain TTL, and the add-on list
looks up every chart repo's project and branches, so any load more than a TTL
after the last one waited on GitLab for each chart repo's `get_project`
(about 0.18 s) and `list_branches` (about 0.1 s). On the team's sandbox every
warm `GET /api/day2/addons` took 0.5 to 1.0 s; the team list and fleet
defaults, mostly under 0.1 s.

They now answer stale while one read refreshes them, as the rest do: within
the minute (`MAX_AGE`), a failed refresh keeps the last answer and is logged;
after it, a read fetches inline and an unreachable GitLab fails the page.
"No such project" is an answer and is refreshed the same way, and a moved or
renamed chart repo (`repourl-moved`) is seen on the first read after the
refresh. A version (a branch) made in the chart repo shows within the same
minute.

Pinned by `apps/day2-service/tests/unit/infrastructure/test_chart_repository.py`:
past the TTL the add-on list answers with no GitLab call awaited, and three
lists share one refresh of each lookup; a values file the same; a moved repo,
a repo that appears, and an unreachable GitLab after the minute.

Left with a plain TTL, on purpose: the MR lists (they decide duplicate
creates and placement), audit history, day1's commit and MR diffs (one read
when a page opens), day2's day1 index (keyed by commit and rebuilt from the
held archive without a GitLab call), and other systems' live state
(server-scan rows, segments-manager, the uninstall runs, the MCE hub, day1's
call to day2's installed list).

## Amendment (2026-12-11): day2 keeps its reads warm while it is used, and a chart repo's details may be 10 minutes old

The user: reaching the add-ons is sometimes slow, and so is editing one. The
cache was not cold by accident. A value is answered stale for at most a
minute (`MAX_AGE`), so after a quiet minute the next page waited on GitLab
for what every day2 page starts from: the team list, then each team repo's
head and Wingman's access to it, and the day1 project and head; on the add-on
pages, each chart repo's project and branches too. Save in Edit add-on runs a
preview (`?dry_run=true`) that loads the same, so it waited too. The
alternative this ADR rejected, "a background loop that keeps every head
fresh", was rejected for its cost while nobody is looking; that cost is
avoided by running it only while someone is.

**The keep-warm round** (`start_keep_warm` and `Activity`,
`wingman_core.infrastructure.warm_up`; wired in `wingman_day2.main`):

- Every 45 s (`KEEP_WARM_EVERY`), if a logged-in day2 request arrived in the
  last 30 minutes (`KEEP_WARM_WHILE_USED_WITHIN`; a dependency on every
  `/api/day2` route notes it once the token is verified), day2 reads again
  the team list, each team repo's head and Wingman's access to it, the day1
  project and head, and the project and branches of each chart repo a page
  looked up in those 30 minutes. A head that moved has its archive read in
  the round, so the next page finds the new commit's files.
- It reads with `TtlCache.refresh` (`RepoSnapshots.refresh` for a head): the
  answer replaces the held one before its TTL is over, readers get the held
  value meanwhile, and a fetch of the key already running is joined. A
  write's invalidation still wins (ADR-0011): a round that read GitLab before
  the write is not kept, so a person's own change shows at once, as before.
- Nobody for 30 minutes: no round, and an idle Wingman makes no GitLab call
  (ADR-0054). Each replica runs its own, for the requests it served (one
  replica per service is the default, ADR-0011).
- A failed round is logged and counted
  (`wingman_keep_warm_rounds_total{outcome="failed"}`, `docs/ops/metrics.md`),
  and the next waits twice as long, up to eight times (six minutes), until
  one succeeds. A chart repo GitLab refuses is that chart's problem, shown on
  its page (`catalog.unreadable`), and is left out; GitLab unreachable fails
  the round. The round never writes. It starts with the app and is cancelled
  and awaited when the app stops.
- Nothing is answered older than before: the TTL and the minute are
  unchanged. The round only keeps values from reaching the minute while
  people use day2.

Rejected: settings for the interval and the window (constants: nobody asked
to tune them, and the chart gains no value); refreshing `values.yaml` and
the MR lists in the round (not what the add-on pages wait on); the same for
day1 (its list was not reported slow, and its webhook clears what changes).

What it costs GitLab, while someone used day2 in the last 30 minutes: each
45 s, two calls per team repo (`get_branch`, `access_level`), two per chart
repo looked up (`get_project`, `list_branches`) and three more (the team
list, day1's project and head), plus an archive per repo that moved. With
20 team repos and 50 chart repos that is about 143 calls a round, three a
second; a page loaded past its TTL already makes the same reads.

Pinned by:
- `packages/wingman-core/tests/unit/infrastructure/test_cache.py`: `refresh`
  reads again before the TTL while readers get the held value, joins a fetch
  already running, keeps the held value when it fails, and is not kept
  across a write's invalidation;
- `test_snapshots.py`: a refresh checks the head before the TTL and reads a
  moved head's files;
- `test_warm_up.py` (core): a round runs only while someone used the
  service, stops when idle and starts again with the next request; a failed
  round is logged, counted and backs off, and the loop goes on;
- day2 `tests/api/test_warm_up.py`: no round and no GitLab call until a
  logged-in request (a 401 is none), then each round reads every team repo's
  head and access, day1's head and the chart repos the add-on list looked
  up; a failed round is counted and the rounds go on; a merge shows at once
  while the rounds run; the task is cancelled with the app;
- day2 `test_chart_repository.py`: the round reads again the chart repos a
  page looked up in the window and leaves the others, leaves one GitLab
  refuses, and fails on an unreachable GitLab.

**A chart repo's project and versions may be up to 10 minutes old**
(`CHART_MAX_AGE`, `GitLabChartRepository`; `stale_for(ttl, max_age)`): past
the minute they are still answered while one read refreshes them, until
they are 10 minutes old. Everything else keeps the minute: a team repo's
files, the team list, access, the day1 repo, and a chart's `values.yaml`.

- Why these: a chart repo holds one frozen release per branch and changes
  only when its team cuts a version; Wingman never writes to it. They are
  the add-on pages' slowest reads after a quiet spell (a `get_project` and
  a `list_branches` per chart repo, after the head checks), and the round
  keeps them within the minute while people use day2 anyway: the 10 minutes
  matter only for the first page after nobody has, then it answers at once.
- What it costs: after a quiet spell, a new version (a branch) can take up
  to 10 minutes to show, and so can a chart repo that moved or appeared: the
  first page shows what it had and refreshes, the next shows the new one.
  This replaces the 2026-11-13 amendment's "within the same minute" for
  that case. GitLab unreachable fails the page once the 10 minutes are over
  (ADR-0004), as the minute did.
- Rejected: 10 minutes for every day2 read (a team repo is what people edit,
  and someone else's merge must show within the minute); a setting for it
  (a constant, like the minute).

Pinned by `test_cache.py` (a reader names a longer bound) and day2
`test_chart_repository.py`: past the minute a chart repo's project and
versions answer at once while a team repo's head is read first, and past
the 10 minutes the chart repo is read first too; an unreachable GitLab keeps
the versions for the 10 minutes, then fails the list.

**Measured** with `scripts/dev/bench_day2_reads.py --latency 0.2` (the
fixtures' four team repos and five chart repos, 0.2 s a GitLab call, time
scaled down; `--before` turns this amendment off). Each page has a cache of
its own, so none warms another's reads:

| Page | Within the minute | After a quiet minute, day2 used in the last 30 minutes | Nobody for 30 minutes, chart details within 10 minutes | Past the 10 minutes |
|---|---|---|---|---|
| The add-ons page (`/addons`, `/fleet-defaults`, `/teams`) | 0.03 s | 1.03 s, 21 calls → 0.03 s | 1.03 s → 0.83 s | 1.04 s, unchanged |
| An add-on's page | 0.02 s | 1.23 s, 10 calls → 0.04 s | 1.23 s → 0.83 s | 1.24 s, unchanged |
| Edit add-on, Save: the preview | 0.02 s | 0.82 s, 8 calls → 0.04 s | 0.82 s, unchanged (no chart lookup) | 0.82 s, unchanged |
| Edit add-on, Save: opening the MR | 0.41 s | 0.41 s, unchanged (the write) | 0.41 s | 0.41 s |

A new pod's first load (1.3 to 1.7 s) is unchanged: the warm-up pays it as
the pod starts.

## Amendment (2026-12-19): live status finds every cluster in one listing, and reads no history

The user was told bulk status slowed down with the square of the clusters,
and it did. `StatusService.status` found each cluster with
`ClusterService.locate`, which listed the whole day1 tree again
(`read_tree`: every file path of the repo turned into sorted entries, then
parsed), and read the file with its last change (`ClusterService.get`): a
history lookup per cluster, only to learn the HostedCluster's name. A
viewer's request also found each name with `Day1Tree.find`, which sorted
every cluster again. The clusters list and the overview ask for every
cluster's status every 2 minutes.

- **One listing per request.** `POST /bulk-status` finds every cluster in the
  listing it already reads (`StatusService.statuses(..., tree=)`, then
  `ClusterService.locate(..., tree=)`); `statuses` without one reads one.
- **The HostedCluster is read from the file alone**
  (`ClusterService.hosted_cluster`), never its history: what the file
  renders does not depend on who changed it last. The single status and its
  stream take the same path. A failed history lookup can no longer fail a
  status read, and a new pod no longer asks GitLab for every file's history
  at once (bulk status had no bound on them; the list keeps 16).
- **`Day1Tree` sorts and indexes its cluster files once**, when it is made:
  `find` is a lookup. A viewer's approvals and audit find each merge
  request's cluster the same way.
- The answers, errors and a viewer's redaction are unchanged: a file found
  once under the MCE asked for is read; none, or two, is derived from the
  name, as before.

**Measured** with `scripts/dev/bench_day1_status.py` (generated cluster
files, each a distinct text, over six MCEs; the hub answers at once and
GitLab without latency, so the times are Wingman's own CPU; a request holds
at most 500 clusters, so 1,000 is two), before → after:

| Clusters | New pod, no warm-up | Warm | A viewer's, warm | Tree listings per request | File histories asked, new pod |
|---|---|---|---|---|---|
| 50 | 0.10 s → 0.08 s | 0.014 s → 0.002 s | 0.015 s → 0.002 s | 51 → 1 | 50 → 0 |
| 200 | 0.41 s → 0.26 s | 0.13 s → 0.005 s | 0.14 s → 0.006 s | 201 → 1 | 200 → 0 |
| 500 | 1.48 s → 0.63 s | 0.72 s → 0.011 s | 0.80 s → 0.015 s | 501 → 1 | 500 → 0 |
| 1,000 | 4.66 s → 1.26 s | 3.02 s → 0.024 s | 3.31 s → 0.035 s | 1,002 → 2 | 1,000 → 0 |

What a new pod still pays is the archive and the first parse of every file,
which the warm-up pays as the pod starts. A viewer's request lists the tree
once more, for the names it hides.

Pinned by day1 `tests/api/test_status_api.py` (bulk status over 40 clusters
on a new pod lists the tree once, twice for a viewer, and asks no history)
and `tests/unit/application/test_status.py` (`statuses` without a listing
reads one; one status reads no history).
