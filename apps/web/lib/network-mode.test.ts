import { describe, expect, it } from "vitest";
import { importOf, localLabel, modeHint, modeLine, modeWarns, switchEntries } from "./network-mode";
import type { NetworkBoard, NetworkImport } from "@/types";

const NOW = Date.parse("2026-12-21T10:00:00Z");

function imported(overrides: Partial<NetworkImport> = {}): NetworkImport {
  return {
    network: "network2", imported: true, ok: true, stale: false, error: null,
    last_run_at: "2026-12-21T09:56:00Z", last_success_at: "2026-12-21T09:56:00Z", generated_at: "2026-12-21T09:55:00Z",
    clusters: 12, flavors: 4, policies: 3, ...overrides,
  };
}

const board = (imports: NetworkImport[], network: string | null = "network1"): NetworkBoard => ({ network, imports });

describe("the network switch and its mode (ADR-0081)", () => {
  it("offers nothing to switch to while nothing is imported", () => {
    expect(switchEntries(undefined, null)).toEqual([]);
    expect(switchEntries(board([]), null)).toEqual([]);
    expect(switchEntries(board([imported({ imported: false })]), null)).toEqual([]);
  });

  it("lists this network first, then each imported one", () => {
    expect(switchEntries(board([imported(), imported({ network: "network3", imported: false })]), null)).toEqual([
      { network: null, label: "network1" },
      { network: "network2", label: "network2" },
    ]);
  });

  it("keeps the one shown even when its copy is gone, so it can be left", () => {
    expect(switchEntries(board([]), "network9").map((e) => e.label)).toEqual(["network1", "network9"]);
    expect(switchEntries(board([imported({ imported: false })]), "network2").map((e) => e.label)).toEqual(["network1", "network2"]);
  });

  it("calls this network by its name, or plainly when it has none", () => {
    expect(localLabel(board([], null))).toBe("This network");
    expect(localLabel(board([]))).toBe("network1");
  });

  it("says the mode in a few words", () => {
    expect(modeLine("network2", imported(), NOW)).toBe("network2 · read-only · synced 4 min ago");
    expect(modeLine("network2", imported({ imported: false, last_success_at: null }), NOW)).toBe("network2 · read-only · not imported yet");
    expect(modeLine("network9", null, NOW)).toBe("network9 · read-only · not imported here");
  });

  it("warns when the copy is stale, failed, missing or unknown, and is calm otherwise", () => {
    expect(modeWarns(imported())).toBe(false);
    expect(modeWarns(imported({ stale: true }))).toBe(true);
    expect(modeWarns(imported({ ok: false, error: "query info failed" }))).toBe(true);
    expect(modeWarns(imported({ imported: false }))).toBe(true);
    expect(modeWarns(null)).toBe(true);
  });

  it("puts the details in the hint", () => {
    const at = (iso: string) => iso.slice(11, 16);
    expect(modeHint("network2", imported({ stale: true, ok: false, error: "query info failed" }), at, NOW)).toEqual([
      "A read-only copy of network2's Wingman, imported over the metrics bridge.",
      "Built there 09:55",
      "Last import 09:56, 4 min ago",
      "Stale: no import for longer than expected.",
      "Last try failed: query info failed",
    ]);
    expect(modeHint("network2", imported({ imported: false, last_success_at: null }), at, NOW)).toContain(
      "No import has arrived since this Wingman started."
    );
    expect(modeHint("network9", null, at, NOW)).toEqual(["This Wingman does not import network9."]);
  });

  it("dates a carried file by when it was built there, not by when it was read again", () => {
    const at = (iso: string) => iso.slice(11, 16);
    const carried = imported({ mode: "file", generated_at: "2026-12-21T07:00:00Z" });
    expect(modeLine("network2", carried, NOW)).toBe("network2 · read-only · exported 3 h ago");
    expect(modeHint("network2", carried, at, NOW)).toEqual([
      "A read-only copy of network2's Wingman, from its export, carried over as a file.",
      "Built there 07:00",
    ]);
    const old = imported({ mode: "file", ok: false, stale: true, error: "the file carried over was built …: carry a newer one" });
    expect(modeWarns(old)).toBe(true);
    expect(modeHint("network2", old, at, NOW)).toContain("the file carried over was built …: carry a newer one");
    const none = imported({ mode: "file", imported: false, ok: false, last_success_at: null, generated_at: null });
    expect(modeLine("network2", none, NOW)).toBe("network2 · read-only · not imported yet");
    expect(modeHint("network2", none, at, NOW)).toContain("No file has been carried over yet.");
  });

  it("finds a network's import", () => {
    expect(importOf(board([imported()]), "network2")?.clusters).toBe(12);
    expect(importOf(board([imported()]), "network3")).toBeNull();
    expect(importOf(undefined, "network2")).toBeNull();
  });
});
