import { describe, expect, it } from "vitest";
import { isApplePlatform } from "@/lib/keyboard";
import { isSearchShortcut, isSlashShortcut, searchKeyShortcuts, searchShortcutHint } from "./keys";

/** Chrome 131's user agents, as each platform sends them. */
const WINDOWS_CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MAC_CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const LINUX_FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0";

describe("isApplePlatform", () => {
  it("reads Chrome's client hint first: Windows is never Apple's, whatever the legacy fields say", () => {
    expect(isApplePlatform({ userAgentData: { platform: "Windows" }, platform: "Win32", userAgent: WINDOWS_CHROME })).toBe(false);
    expect(isApplePlatform({ userAgentData: { platform: "Windows" }, platform: "MacIntel" })).toBe(false);
    expect(isApplePlatform({ userAgentData: { platform: "macOS" }, platform: "MacIntel", userAgent: MAC_CHROME })).toBe(true);
    expect(isApplePlatform({ userAgentData: { platform: "Linux" } })).toBe(false);
    expect(isApplePlatform({ userAgentData: { platform: "Chrome OS" } })).toBe(false);
  });

  it("falls back to navigator.platform where there is no hint (Firefox, Safari)", () => {
    expect(isApplePlatform({ platform: "Win32", userAgent: WINDOWS_CHROME })).toBe(false);
    expect(isApplePlatform({ platform: "MacIntel" })).toBe(true);
    expect(isApplePlatform({ platform: "iPad" })).toBe(true);
    expect(isApplePlatform({ platform: "iPhone" })).toBe(true);
    expect(isApplePlatform({ userAgentData: { platform: "" }, platform: "Linux x86_64" })).toBe(false);
  });

  it("then to the user agent, where Windows' AppleWebKit is not a Mac", () => {
    expect(isApplePlatform({ userAgent: WINDOWS_CHROME })).toBe(false);
    expect(isApplePlatform({ userAgent: LINUX_FIREFOX })).toBe(false);
    expect(isApplePlatform({ userAgent: MAC_CHROME })).toBe(true);
    expect(isApplePlatform({ userAgentData: null, platform: "", userAgent: MAC_CHROME })).toBe(true);
    expect(isApplePlatform(undefined)).toBe(false);
  });
});

const field = (tagName: string, isContentEditable = false) => ({ tagName, isContentEditable }) as unknown as EventTarget;
const key = (overrides: Partial<Parameters<typeof isSearchShortcut>[0]> = {}) => ({
  key: "k",
  code: "KeyK",
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  defaultPrevented: false,
  target: field("BODY"),
  ...overrides,
});

describe("isSearchShortcut", () => {
  it("is Ctrl+K on Windows and Linux, never ⌘K there", () => {
    expect(isSearchShortcut(key({ ctrlKey: true }), false)).toBe(true);
    expect(isSearchShortcut(key({ ctrlKey: true, key: "K" }), false)).toBe(true);
    expect(isSearchShortcut(key({ metaKey: true }), false)).toBe(false);
    expect(isSearchShortcut(key(), false)).toBe(false);
  });

  it("is ⌘K on a Mac, leaving Ctrl+K to the field (delete to the end of the line)", () => {
    expect(isSearchShortcut(key({ metaKey: true }), true)).toBe(true);
    expect(isSearchShortcut(key({ ctrlKey: true }), true)).toBe(false);
    expect(isSearchShortcut(key({ ctrlKey: true, metaKey: true }), true)).toBe(false);
  });

  it("works while typing in a field, a textarea or an editor", () => {
    expect(isSearchShortcut(key({ ctrlKey: true, target: field("INPUT") }), false)).toBe(true);
    expect(isSearchShortcut(key({ ctrlKey: true, target: field("TEXTAREA") }), false)).toBe(true);
    expect(isSearchShortcut(key({ metaKey: true, target: field("DIV", true) }), true)).toBe(true);
  });

  it("is not another chord: Alt or Shift held, another letter", () => {
    expect(isSearchShortcut(key({ ctrlKey: true, shiftKey: true }), false)).toBe(false);
    expect(isSearchShortcut(key({ ctrlKey: true, altKey: true }), false)).toBe(false);
    expect(isSearchShortcut(key({ ctrlKey: true, key: "j", code: "KeyJ" }), false)).toBe(false);
  });

  it("takes the K key's position on a layout whose letter is not Latin (Hebrew's ל)", () => {
    expect(isSearchShortcut(key({ ctrlKey: true, key: "ל", code: "KeyK" }), false)).toBe(true);
    expect(isSearchShortcut(key({ ctrlKey: true, key: "ח", code: "KeyJ" }), false)).toBe(false);
  });
});

describe("isSlashShortcut", () => {
  const slash = (overrides: Partial<Parameters<typeof isSlashShortcut>[0]> = {}) => key({ key: "/", code: "Slash", ...overrides });

  it("is / outside a field, Shift allowed (a layout may need it)", () => {
    expect(isSlashShortcut(slash())).toBe(true);
    expect(isSlashShortcut(slash({ shiftKey: true }))).toBe(true);
    expect(isSlashShortcut(slash({ target: field("BUTTON") }))).toBe(true);
  });

  it("is a character while typing: an input, a textarea, a select, an editor", () => {
    for (const tag of ["INPUT", "TEXTAREA", "SELECT"]) expect(isSlashShortcut(slash({ target: field(tag) }))).toBe(false);
    expect(isSlashShortcut(slash({ target: field("DIV", true) }))).toBe(false);
  });

  it("is not with Ctrl, ⌘ or Alt, nor once a page took it for its own search box", () => {
    expect(isSlashShortcut(slash({ ctrlKey: true }))).toBe(false);
    expect(isSlashShortcut(slash({ metaKey: true }))).toBe(false);
    expect(isSlashShortcut(slash({ altKey: true }))).toBe(false);
    expect(isSlashShortcut(slash({ defaultPrevented: true }))).toBe(false);
    expect(isSlashShortcut(key())).toBe(false);
  });
});

describe("the hint", () => {
  it("says Ctrl K to Windows and Linux, ⌘K to a Mac, and never ⌘ to Windows", () => {
    expect(searchShortcutHint(false)).toBe("Ctrl K");
    expect(searchShortcutHint(false)).not.toContain("⌘");
    expect(searchShortcutHint(true)).toBe("⌘K");
    expect(searchKeyShortcuts(false)).toBe("Control+K /");
    expect(searchKeyShortcuts(true)).toBe("Meta+K /");
  });
});
