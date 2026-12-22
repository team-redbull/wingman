/**
 * Where a request goes while another network is shown (ADR-0081): only the
 * reads day1 mirrors from that network's imported copy leave the browser,
 * to `/api/day1/networks/<network>/…`, in the same shapes as this network's
 * routes. A write is refused before it is sent (the network is read-only
 * here); any other read is answered as a feature this deployment does not
 * have, so no answer of this network is ever shown as the other's.
 */

/** Always this network's, whichever is shown: the login, the networks themselves, the builds. */
const LOCAL: readonly RegExp[] = [/^\/api\/auth\//, /^\/api\/day1\/networks$/, /^\/api\/day[12]\/build$/];

/** A cluster's name in a path, not one of the cluster routes' own words. */
const CLUSTER = "(?!drift-summary$|bulk-status$|name-suggestion$|preview$)[^/]+";
/** A flavor's name in a path, not the shared template. */
const FLAVOR = "(?!template$)[^/]+";

/** The day1 reads mirrored for another network, by their path under `/api/day1`. */
const DAY1_MIRRORED: readonly RegExp[] = [
  /^\/clusters$/,
  /^\/clusters\/drift-summary$/,
  new RegExp(`^/clusters/${CLUSTER}$`),
  new RegExp(`^/clusters/${CLUSTER}/(drift|current-yaml|network|scale|scale-run|status)$`),
  /^\/mces$/,
  /^\/specs$/,
  new RegExp(`^/specs/${FLAVOR}$`),
  new RegExp(`^/specs/${FLAVOR}/(clusters|drift)$`),
  /^\/policies$/,
  /^\/freezes$/,
];

/** day2's reads mirrored by day1 for another network, under `/api/day1/networks/<network>/day2`. */
const DAY2_MIRRORED: readonly RegExp[] = [/^\/clusters\/[^/]+\/addons$/];

/**
 * The clusters' live phases, a read sent as a POST: its mirror is a GET of
 * every cluster of the copy, since another network has no route but GETs.
 */
const BULK_STATUS = "/api/day1/clusters/bulk-status";

/** What to do with one request. */
export type NetworkRoute =
  /** `asGet`: send it as a GET without its body, whatever the caller asked. */
  | { kind: "send"; path: string; asGet?: true }
  | { kind: "refuse"; status: 403 | 501; code: "FORBIDDEN" | "FEATURE_DISABLED"; detail: string };

/** The hint a write's button carries while another network is shown. */
export function readOnlyHint(network: string): string {
  return `${network} is read-only here`;
}

/** What a page or a read says it is not, while another network is shown. */
export function notAvailableText(network: string): string {
  return `Not available for ${network}`;
}

/**
 * The request for `path` (with its query) while `network` is shown: as it
 * is for this network (`null`), rewritten to the other network's mirrored
 * route, or refused before it is sent.
 */
export function routeRequest(path: string, method: string, network: string | null): NetworkRoute {
  const queryAt = path.indexOf("?");
  const pathname = queryAt >= 0 ? path.slice(0, queryAt) : path;
  const query = queryAt >= 0 ? path.slice(queryAt) : "";
  if (network === null || LOCAL.some((p) => p.test(pathname))) return { kind: "send", path };
  const base = `/api/day1/networks/${encodeURIComponent(network)}`;
  if (pathname === BULK_STATUS) return { kind: "send", path: `${base}/clusters/bulk-status`, asGet: true };
  const verb = method.toUpperCase();
  if (verb !== "GET" && verb !== "HEAD") {
    return { kind: "refuse", status: 403, code: "FORBIDDEN", detail: readOnlyHint(network) };
  }
  const day1 = pathname.startsWith("/api/day1/") ? pathname.slice("/api/day1".length) : null;
  if (day1 !== null && DAY1_MIRRORED.some((p) => p.test(day1))) return { kind: "send", path: `${base}${day1}${query}` };
  const day2 = pathname.startsWith("/api/day2/") ? pathname.slice("/api/day2".length) : null;
  if (day2 !== null && DAY2_MIRRORED.some((p) => p.test(day2))) return { kind: "send", path: `${base}/day2${day2}${query}` };
  return unavailable(network);
}

function unavailable(network: string): NetworkRoute {
  return { kind: "refuse", status: 501, code: "FEATURE_DISABLED", detail: notAvailableText(network) };
}
