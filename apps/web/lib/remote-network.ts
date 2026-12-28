/**
 * Which network the app shows (ADR-0081): this one (no parameter), or one
 * other network another Wingman's export was imported from, read-only
 * (`?network=network2`). Never both at once.
 *
 * The shown network lives in the URL, so links and reloads keep it; the
 * `NetworkSync` component copies it into `useNetworkStore`, the providers
 * give each network its own query cache, and the API client reads
 * `requestNetwork()` to send every read to that network's routes.
 */

/** The URL parameter that names another network. */
const NETWORK_PARAM = "network";

let forRequests: string | null = null;

/** The other network the API client sends reads to; `null`: this network. */
export function requestNetwork(): string | null {
  return forRequests;
}

/** Set by the providers as they render the shown network's tree, before any of its reads starts. */
export function setRequestNetwork(network: string | null): void {
  forRequests = network;
}

/** The network a query string names; `null` for none or an empty one. */
export function networkIn(search: string | URLSearchParams): string | null {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  return params.get(NETWORK_PARAM) || null;
}

/**
 * `href` showing `network`: its `?network=` set, or removed for this network
 * (`null`); every other parameter and the hash kept. A link to another site
 * is left as it is.
 */
export function withNetwork(href: string, network: string | null): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//")) return href;
  const hashAt = href.indexOf("#");
  const hash = hashAt >= 0 ? href.slice(hashAt) : "";
  const rest = hashAt >= 0 ? href.slice(0, hashAt) : href;
  const queryAt = rest.indexOf("?");
  const path = queryAt >= 0 ? rest.slice(0, queryAt) : rest;
  const params = new URLSearchParams(queryAt >= 0 ? rest.slice(queryAt + 1) : "");
  if (network) params.set(NETWORK_PARAM, network);
  else params.delete(NETWORK_PARAM);
  const query = params.toString();
  return `${path}${query ? `?${query}` : ""}${hash}`;
}

/** Each page another network's copy can show (ADR-0081), by its path. */
const REMOTE_PAGES: readonly RegExp[] = [
  /^\/$/,
  /^\/clusters$/,
  /^\/clusters\/(?!new$)[^/]+$/,
  /^\/clusters\/(?!new$)[^/]+\/addons$/,
  /^\/specs$/,
  /^\/specs\/(?!new$)[^/]+$/,
  /^\/infrastructure$/,
  /^\/mces$/,
  /^\/seeds$/,
  /^\/policies$/,
  // This Wingman's own pages, the same whichever network is shown: its documentation and settings
  /^\/docs(\/.*)?$/,
  /^\/settings$/,
];

/** Whether the page at `pathname` can show another network's copy; any other says it is not available. */
export function shownInRemote(pathname: string): boolean {
  return REMOTE_PAGES.some((page) => page.test(pathname));
}

/**
 * Where the switch goes from `pathname`: the same page, or a detail page's
 * list (a cluster, a flavor or an MCE may not exist in the other network).
 * Its filters are left behind: they name the other network's sites and MCEs.
 */
export function switchTarget(pathname: string, network: string | null): string {
  const list = /^\/(clusters|specs|mces|seeds)\/[^/]+/.exec(pathname);
  return withNetwork(list ? `/${list[1]}` : pathname, network);
}
