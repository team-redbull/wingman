/** Elements whose keys are text: a page's shortcut never fires while one has focus. */
const FIELDS = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/**
 * Typing in a field (an input, a textarea, a select or anything
 * contenteditable): a key there is a character, not a page's shortcut.
 * Duck-typed on `tagName` and `isContentEditable`, so it needs no DOM to test.
 */
export function isTyping(target: EventTarget | null): boolean {
  if (target === null || typeof target !== "object") return false;
  const element = target as { tagName?: unknown; isContentEditable?: unknown };
  return element.isContentEditable === true || (typeof element.tagName === "string" && FIELDS.has(element.tagName));
}

/** What `navigator` says of the platform: Chromium's client hint, the legacy field, the user agent. */
export interface PlatformHints {
  userAgentData?: { platform?: string } | null;
  platform?: string;
  userAgent?: string;
}

/** A platform name of Apple's: `macOS` (the hint), `MacIntel`, `iPhone`, `iPad` (the legacy field). */
const APPLE_PLATFORM = /^(mac|iphone|ipad|ipod|ios)/i;
/** The same in a user agent: a Windows one says `AppleWebKit`, never these. */
const APPLE_AGENT = /Macintosh|Mac OS X|iPhone|iPad|iPod/;

/**
 * Whether the browser runs on a Mac (or an iPhone or iPad), whose shortcuts
 * take ⌘ where Windows and Linux take Ctrl. Chrome's `userAgentData.platform`
 * first (`Windows`, `macOS`, `Linux`), then `navigator.platform`, then the
 * user agent: the first that says anything decides.
 */
export function isApplePlatform(hints: PlatformHints | undefined): boolean {
  const hinted = hints?.userAgentData?.platform;
  if (hinted) return APPLE_PLATFORM.test(hinted);
  if (hints?.platform) return APPLE_PLATFORM.test(hints.platform);
  return APPLE_AGENT.test(hints?.userAgent ?? "");
}
