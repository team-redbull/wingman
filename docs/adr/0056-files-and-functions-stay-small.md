# ADR-0056: Files and functions stay small

Date: 2026-11-13
Status: Accepted; amended 2026-11-17 (an external system's area is one folder per side:
`apps/web/features/<area>/` and `wingman_day1/integrations/<system>/`), 2026-11-23 (the
web's two areas were removed, and `apps/web/features/` with them), 2026-12-08 (day1's
composition root is the `composition/` package; `main.py` is only the app entry), and
2026-12-11 (day2's typed calls are `apps/web/lib/api/day2/`, as day1's)

## Context

A code-organisation audit of main (2026-11-13) counted 341 source files and
72,142 lines (Python and TS/TSX under `apps/`, `packages/` and `scripts/`,
tests left out). 50 files were over 400 lines and 5 over 1,000. The two
languages had different problems:

- **Python: a few modules are too big, but their functions are small.** Two
  schema modules (day1 2,070 lines, day2 1,433), three application services
  and a few adapters hold the weight; ruff's `C901` at complexity 12 flags 8
  of 1,868 functions.
- **Web: whole features are written as one component.** 9 of the 21 files
  over 400 code lines were route `page.tsx` files. `NewClusterPage` was one
  function of 1,193 code lines with complexity 202; 17 functions had over
  200 code lines and 18 a complexity over 30.

Nothing stopped a file or a function from growing, and every feature PR
added to the same few files (three branches in flight edited the docs page
at once). server-scan and herzi enforce no file length; herzi gates
cyclomatic complexity (gocyclo, 30) and server-scan keeps a baseline that
may only shrink for comment density. Wingman's npm audit allowlist
(ADR-0032) already works that way.

## Decision

### The limits, and baselines that only shrink

| Guard | Limit | Where | Exemptions today |
|---|---|---|---|
| File size, Python and TS/TSX | **500** physical lines (`wc -l`); **800** for tests (a path through a `tests/` or `e2e/` folder) | `scripts/check-file-size.py`, in `scripts/gate.sh python` and CI's Python job; it checks both languages | 42 files in `scripts/file-size-baseline.txt` (21 Python, 19 TS/TSX, 1 test; day2's schemas.py was split first, 3.14.1) |
| Python complexity | ruff `C901`, max-complexity **12** | `ruff check` | 8 functions, `# noqa: C901 - baseline: <why>` |
| Python statements | ruff `PLR0915`, ruff's default **50** | `ruff check` | 3 functions (two in `scripts/dev/day1_live_e2e.py`, one test) |
| Web function length | ESLint `max-lines-per-function` **200**, blank lines and comments not counted | `npm run lint` | 17 functions |
| Web complexity | ESLint `complexity` **30** | `npm run lint` | 18 functions (25 functions in all carry an exemption) |

- **The baseline only shrinks.** A listed file has a ceiling, its line count
  when it was listed. It may shrink and never grow past it; a ceiling is
  never raised and no file is added. An entry whose file is back within the
  limit, or gone, fails the check, so the change that splits a file removes
  its line. When a listed file shrinks, lower its ceiling (the check prints a
  note). `--list` prints the offenders as baseline lines.
- **Exemptions only shrink too.** Each existing offender is exempted on the
  function itself: `# noqa: C901 - baseline: <why>`, or
  `// eslint-disable-next-line <rule> -- size baseline (ADR-0056)` on the line
  above it. ruff's `RUF100` and ESLint's
  `reportUnusedDisableDirectives: "error"` fail an exemption that no longer
  suppresses anything, so splitting a function forces its comment out.
  **Never add an exemption or a baseline entry: split the code.** A case
  that truly cannot be split amends this ADR first.
- **Not checked**: shadcn's generated `apps/web/components/ui/`, the vendored
  `apps/day2-service/tests/oracle/render_chain.py`, `*.d.ts`, and
  `dev/gitlab-fixtures/`. The ESLint function rules skip `e2e/` (a
  `describe` block is long by nature; the file limit covers tests).

### Where code goes

New code follows these; existing code moves to them one refactor PR at a
time.

**Python (all three packages)**
1. `api/v1/<resource>.py` is one router per URL resource; its request and
   response models are in `api/v1/<resource>_schemas.py`. `api/v1/schemas.py`
   keeps only the models two or more routers use. A router past ~15 routes
   splits by sub-resource (`cluster_nodes.py`, `cluster_sync.py`).
2. `application/<area>.py` holds one area's use cases. Past ~15 public methods
   or 500 lines, split by use case: separate services, or a package
   `application/<area>/` with a module per use case and shared module
   functions. Don't grow a base class.
3. `infrastructure/<system>/` is a sub-package once a system has more than one
   module: `adapter.py` (the real one), `parse.py` (wire to domain),
   `cached.py` (the cache decorator). Fakes go in `infrastructure/fakes/`.
4. The composition root is `main.py`, plus at most a `composition/` package.
   Nothing else wires adapters.
5. API dependencies go in `api/deps.py` and errors in `api/errors.py`, the
   same place in every service.

**Web (`apps/web`)**
1. `app/**/page.tsx` and `layout.tsx` are route entries only: read params
   and search params, guard roles, render one feature component (aim for
   ≤ 150 lines). No `useQuery`, `useMutation` or `api.*` in a route file,
   and no file in `app/` other than Next's file conventions.
2. API paths and query keys are named in one module per service:
   `lib/day2.ts` (`day2Api`, `day2Keys`) and `lib/api/day1/` (`day1Api`,
   `day1Keys`, one file per area; since 3.18.5). The review and audit routes
   of both services are in the day1 module, since their keys share one
   namespace.
   Query and mutation hooks sit beside it or in the feature folder;
   components never call `api.get` themselves.
3. `components/<area>/` holds the UI. A flow over ~300 lines gets a folder,
   `components/<area>/<flow>/`, like `specs/flavor-editor/` and
   `specs/import-clusters/`: a file per section, step, tab or dialog,
   `use-<flow>.ts` for its state, `model.ts` for its pure logic.
4. A `.tsx` file exports components and their props types only. A helper
   another file imports goes in a `.ts` file: the flow's `model.ts`, or
   `lib/<topic>.ts` when two areas use it.
5. Types are mirrored in `types/<service>/<area>.ts` and imported from
   `@/types` only.

### The numbers

- **500 / 800 lines.** At 500, 85% of the files are already under 400;
  herzi's largest is 501. Docstrings are 10-15% of Wingman's Python, so 500
  physical lines are about 400 of code. Physical lines are what `wc -l` and
  every editor show. Tests read top to bottom and repeat their setup, so
  they get 800 (one test file is over it).
- **C901 at 12.** At 15 it flags one function and guards nothing; at 10 it
  flags 16. 12 holds the line where the code already is.
- **PLR0915 at 50.** The audit measured 0 offenders in `src`; the rule runs on
  everything ruff checks, so the dev script and one end-to-end test are
  exempted. PLR0913 (77 hits, keyword-only constructors) and PLR0911/0912
  (they overlap C901) are not selected.
- **200 lines, complexity 30 per web function.** A component over 200 code
  lines always holds a section, tab or dialog that could be its own file; 150
  would flag 33. JSX's `&&`, `?:` and `??` count as branches, so 20 is
  ordinary in TSX and 30 is where the tangles start (herzi's gocyclo default
  too).
- **Changed from the audit's proposal**: ESLint offenders are exempted per
  function, not by one comment at the top of each file, so an exemption
  excuses only the function it names and not the next one added to the file.

## Alternatives rejected

- **No file-length guard** (server-scan, herzi). The problem is at the top:
  the biggest files are the ones every feature edits, and they kept growing.
- **400 or 600 lines.** 400 would list 50 files; 600 would let the type
  mirrors and nine pages stay as they are.
- **Code lines instead of physical lines.** Another number to explain, and a
  docstring-heavy module would pass at 700 lines on screen.
- **A ruff or ESLint rule for file length.** ruff has none (pylint's C0302 is
  not implemented); ESLint's `max-lines` would cover only TypeScript, and the
  baseline would be per-file disables. One stdlib script covers both.
- **Split everything first, then guard.** The splits take many PRs; the
  guard lands first so nothing grows meanwhile.
- **`react-refresh/only-export-components`** (server-scan's rule) now. It needs
  a new dev dependency (ADR-0003) and flags 20 files today; it lands after
  the helpers move out of `.tsx` files, with no offender left.

## Consequences

- A change that grows a listed file past its ceiling fails: it moves code
  out first. A branch begun before this ADR that adds to a listed file has to
  do the same when it rebases.
- Every split PR deletes its baseline lines and exemptions, so the ratchet
  shows in the diff.
- The web ceilings include each file's one-line exemption comment.
- CI only: the services and the web behave as before; the code gains only
  comments.

## Verification

- `tests/repo/test_ci_scripts.py::TestFileSize`: the limits per kind, what is
  not checked, the line count, a new file over the limit, a listed file that
  grows, shrinks or is back within the limit, a stale entry, the baseline's
  format, and that every committed entry is over its limit.
- 2026-11-13: `python3 scripts/check-file-size.py` passes with 41 entries;
  `scripts/gate.sh ci`, `python` and `web` pass. A probe `# noqa: C901` on a
  simple function fails with `RUF100`, and a probe
  `// eslint-disable-next-line complexity` above one fails with "Unused
  eslint-disable directive".

## Amendment (2026-11-17): an external system's area is one folder on each side

"Where code goes" described one place per layer, so an external system's
area was spread over both lists. Since 2026-11-17 (ADR-0001's amendment of
that date) it is one folder on each side:

- **Web**: `apps/web/features/<area>/` with four folders: `api/` (its API
  paths, query keys and hooks), `types/` (its mirrored types), `lib/` (its
  pure logic) and `components/` (its UI, a folder per flow as rule 3 says).
  Today `features/server-scan/` and `features/segments/`; the file names were
  kept (`features/server-scan/api/server-scan-jobs.ts`). The page routes stay
  in `app/`, thin as rule 1 says. For a feature folder, web rules 2, 3 and 5
  (`lib/api/`, `components/<area>/`, `types/`) read as its own `api/`,
  `components/` and `types/`.
- **day1**: `apps/day1-service/src/wingman_day1/integrations/<system>/`, with
  Python rules 1 to 3 inside it: its routers and their `*_schemas.py` in
  `api/`, its use cases in `application/`, and `infrastructure/` holding
  `adapter.py`, `parse.py`, `cached.py` and its fakes (`fakes/`, or one
  `fake.py`). Its `compose.py` is part of the composition root (rule 4),
  beside `main.py`, `platform_adapters.py` and `compose_*.py`. Its tests are
  in `apps/day1-service/tests/integrations/<system>/`.

The limits are unchanged; the moves added no baseline entry or exemption, and
`main.py`'s ceiling went from 538 to 536.

## Amendment (2026-11-23): the web has no external system's area

The Segments and Server Scan areas were removed (ADR-0047's and ADR-0048's
amendments of that date): the team keeps segments-manager and server-scan
apart from Wingman, and the top bar links to their own UIs. With them went
`apps/web/features/`, its only two folders. What Wingman shows of an external
system's data is a Wingman feature again, placed by the web rules above
(`components/<area>/`, `lib/`, `types/`): a node's server link is
`components/clusters/node-server-link.tsx`, the add-server runs' "started …
ago" is `lib/inventory/runs.ts`. Should Wingman ever rebuild a system's UI
again, the 2026-11-17 amendment above says where it goes. day1's
`integrations/<system>/` stays: it holds the adapters Wingman's own features
read through.

## Amendment (2026-12-08): day1's composition root is a package

Python rule 4 allowed `main.py` plus a `composition/` package; day1 now has
the package and `main.py` keeps only the app entry
(`uvicorn wingman_day1.main:app`). `composition/app.py` builds the app,
`context.py` the routes' `Day1Context`, `adapters.py` the ports, and a module
per system or feature does its part (`hubs.py`, `inventory.py`, `scale.py`,
`upgrades.py`...); an integration's `compose.py` stays in its integration.
A layers contract keeps that order, and no other layer imports the package
or `main`. With it the context lost its `None`s: a feature that is off is
`Off(why)` in its use case's place, and its routes still answer 501 before
they read the request; a port whose absence is only an answer is a null
adapter (`infrastructure/null.py`). The step, and what stays `None` and why,
is in [code-organisation.md](../ideas/code-organisation.md), step 3. ADR-0001's
"one composition root (`main.py`)" reads, for day1, as this package. `main.py`
left the size baseline (518 lines then, 26 now); nothing was added to it.

## Amendment (2026-12-11): day2's calls are `lib/api/day2/`, as day1's

Web rule 2 named `lib/day2.ts` for day2's paths and keys. `day2Api` there was
paths only, so every page called `api.get` itself with a type of its own
choosing. day2 now has the shape day1 has had since 3.18.5:
`apps/web/lib/api/day2/` holds `day2Api`, typed calls by area (`catalog.ts`,
`destinations.ts`, `addons.ts`, `authoring.ts`, as day2's routers are), and
`day2Keys` (`keys.ts`, by the same areas), each key held to its literal by
`keys.test.ts` and each call to its method and path by `calls.test.ts`. An
authoring write is a `DryRunWrite`: `preview` (`?dry_run=true`) and `open`,
typed by its body. The add-on catalog's six reads are one query,
`useCatalog` (`catalogQuery` for a prefetch), so they share one cache
entry. `lib/day2.ts` keeps day2's pure helpers (addressing, the pages' links,
layer roles, findings, problems, team access, sync options). The step is in
[code-organisation.md](../ideas/code-organisation.md), step 4.

## Amendment (2026-12-11): the web's lib/ by area, and one list state

Web rule 4 puts a helper two areas use in `lib/<topic>.ts`; an area with
several such modules now has a folder, `lib/<area>/`, its modules named for
their part (`lib/scale/queries.ts`, `model.ts`, `confirm.ts`...; before
them `lib/inventory/` and `lib/overview/`), and `lib/upgrade/`. Web rule 5
holds without exception: every day1 type is in `types/day1/`, re-exported by
the barrel, and imported from `@/types` (Inventory's were imported from
`@/types/inventory`). A list page keeps its filters, paging and sort in
`useListState` (`hooks/use-list-state.ts`, its rules in `lib/list-state.ts`),
not in `useState` calls of its own; a filter it keeps in the URL stays its
own. The step is [code-organisation.md](../ideas/code-organisation.md)'s fifth;
Approvals and the audit log left their routes on the way, and with them two
size exemptions.
