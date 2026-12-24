/** Any origin no page has: a path is resolved against it, and anything that leaves it is another site. */
const SAME_SITE = "http://wingman.invalid";

/**
 * The login page's `?redirect=`, or `/`: only a same-site path, so it never
 * sends the browser elsewhere, not even as a path the browser reads as
 * another site (`//host`, `/\host`, or either with a tab or newline inside,
 * which the URL parser drops). A kept path keeps its query and hash.
 */
export function safeRedirect(target: string | null): string {
  if (!target?.startsWith("/")) return "/";
  try {
    const url = new URL(target, SAME_SITE);
    return url.origin === SAME_SITE ? `${url.pathname}${url.search}${url.hash}` : "/";
  } catch {
    return "/";
  }
}
