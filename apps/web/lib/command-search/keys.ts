/**
 * Search's keys (ADR-0080): Ctrl+K on Windows and Linux, ⌘K on a Mac, from
 * anywhere, a field included; and `/` outside a field, as on GitHub. Most of
 * the team runs Chrome on Windows, where Ctrl+K is the browser's own "search
 * the address bar": the page takes it first (`preventDefault`), which Chrome
 * allows for Ctrl+K.
 */

import { isTyping } from "@/lib/keyboard";

type KeyEvent = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "target" | "defaultPrevented">;

/**
 * Ctrl+K, or ⌘K on Apple's: never the other one, so a Mac keeps Ctrl+K
 * (delete to the end of the line in a field). The K is the key's letter, or
 * the K key's position when the layout's letter is not Latin (a Hebrew
 * layout gives "ל" there).
 */
export function isSearchShortcut(event: KeyEvent, apple: boolean): boolean {
  const held = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!held || event.altKey || event.shiftKey) return false;
  return /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() === "k" : event.code === "KeyK";
}

/**
 * `/` with no Ctrl, ⌘ or Alt, outside a field, and not already taken by the
 * page: a page with its own search box (Quick Links) takes `/` for it first.
 */
export function isSlashShortcut(event: KeyEvent): boolean {
  if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return false;
  return !event.defaultPrevented && !isTyping(event.target);
}

/** The top bar's hint: `⌘K` on Apple's, `Ctrl K` elsewhere, never ⌘ on Windows. */
export const searchShortcutHint = (apple: boolean): string => (apple ? "⌘K" : "Ctrl K");

/** `aria-keyshortcuts`: the platform's chord, then `/`. */
export const searchKeyShortcuts = (apple: boolean): string => (apple ? "Meta+K /" : "Control+K /");
