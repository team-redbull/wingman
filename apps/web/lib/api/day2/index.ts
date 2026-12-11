/**
 * The day2 service as the web calls it (ADR-0056, web rule 2): `day2Api`,
 * typed calls by area, and `day2Keys`, the query keys. Pages, components and
 * hooks name no `/api/day2` path and spell no key themselves; the add-on
 * catalog's one query is `useCatalog` (use-catalog.ts).
 *
 * One file per area, as day2's routers are: catalog.ts (the catalog, the
 * teams, GitLab's info, the lints), destinations.ts (a destination, its
 * charts and the installs on it), addons.ts (a team's add-ons) and
 * authoring.ts (the writes previewed first: an add-on, its fleet defaults,
 * its OCP-version pins, its installs on MCEs). The review and audit routes
 * are day1Api's (lib/api/day1/approvals.ts says why).
 * A refusal is thrown as lib/api-client's `ApiError`, the RFC 9457 problem
 * day2 answered (ADR-0004); the day2 pages read it with `problemOf`
 * (lib/day2.ts).
 */

import { addonsApi } from "./addons";
import { authoringApi } from "./authoring";
import { catalogApi } from "./catalog";
import { destinationsApi } from "./destinations";

export const day2Api = {
  catalog: catalogApi,
  destinations: destinationsApi,
  addons: addonsApi,
  authoring: authoringApi,
};

export { DAY2_TEAM_REPO_READS, day2Keys } from "./keys";
export type { AuthoringCall } from "./authoring";
