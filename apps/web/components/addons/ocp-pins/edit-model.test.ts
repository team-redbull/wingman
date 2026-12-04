import { describe, expect, it } from "vitest";
import type { AddonOcpVersion, RepoFile } from "@/types/day2";
import { NO_PIN_EDITS, existingDraft, pinsBody, pinsProblem, pinsSummary, withExisting, type PinsEdit } from "./edit-model";
import { withNewRow } from "./model";

const file = (path: string, values: Record<string, unknown> = {}, exists = true): RepoFile => ({
  path,
  exists,
  text: exists ? "x\n" : null,
  values,
  last_commit_id: exists ? "c1" : null,
  problem: null,
});

const pin = (version: string, revision: string | null, values: Record<string, unknown> = {}): AddonOcpVersion => ({
  version,
  target_revision: revision,
  deploy_config: file(`operators/x/ocp-versions/${version}/x.yaml`, revision ? { targetRevision: revision } : {}, revision !== null),
  values_file: file(`operators/x/ocp-versions/${version}/values.yaml`, values, Object.keys(values).length > 0),
  last_commit_id: "c1",
});

const PINS = [pin("4.20.9", "2.0.0", { extra: 1 }), pin("4.16.27", "1.0.0"), pin("4.18.22", null, { a: 1 })];

function touched(edit: PinsEdit, version: string, change: Partial<ReturnType<typeof existingDraft>>): PinsEdit {
  const p = PINS.find((x) => x.version === version);
  if (!p) throw new Error(version);
  return withExisting(edit, version, { ...existingDraft(edit, p), ...change });
}

describe("Edit add-on's pins", () => {
  it("send nothing until one changes, and a pin touched back to itself is no change", () => {
    expect(pinsBody(PINS, NO_PIN_EDITS)).toBeNull();
    const same = touched(NO_PIN_EDITS, "4.20.9", { revision: " 2.0.0 " });
    expect(pinsBody(PINS, same)).toBeNull();
    expect(pinsProblem(PINS, same)).toBeNull();
    expect(pinsSummary(PINS, same)).toBe("4.16.27: 1.0.0 · 4.18.22: values only · 4.20.9: 2.0.0");
    expect(pinsSummary([], NO_PIN_EDITS)).toBe("None: every OCP version gets the add-on's revision");
  });

  it("send each pin added, changed and removed, only what changes, oldest version first", () => {
    let edit = touched(NO_PIN_EDITS, "4.20.9", { revision: "2.1.0" });
    edit = touched(edit, "4.18.22", { values: {} , revision: "main" });
    edit = touched(edit, "4.16.27", { removed: true });
    const [row] = withNewRow([]);
    edit = { ...edit, added: [{ ...row, version: "4.21.3", revision: " 2.1.0 ", values: { b: 2 } }] };
    expect(pinsBody(PINS, edit)).toEqual({
      add: [{ version: "4.21.3", target_revision: "2.1.0", values: { b: 2 } }],
      change: [
        { version: "4.18.22", target_revision: "main", values: {} },
        { version: "4.20.9", target_revision: "2.1.0" },
      ],
      remove: ["4.16.27"],
    });
    expect(pinsProblem(PINS, edit)).toBeNull();
    expect(pinsSummary(PINS, edit)).toBe("3 pins · 2 changed, 1 removed, 1 new in this merge request");
    // Undone before the submit: the pin is kept as it was.
    const undone = touched(edit, "4.16.27", { removed: false });
    expect(pinsBody(PINS, undone)?.remove).toBeUndefined();
  });

  it("are refused as the service refuses them, a removed pin's draft aside", () => {
    expect(pinsProblem(PINS, touched(NO_PIN_EDITS, "4.20.9", { revision: "" }))).toMatch(/^OCP 4\.20\.9: Give the chart revision/);
    expect(pinsProblem(PINS, touched(NO_PIN_EDITS, "4.20.9", { values: null }))).toBe("OCP 4.20.9: Fix the values YAML");
    expect(pinsProblem(PINS, touched(NO_PIN_EDITS, "4.18.22", { values: {} }))).toBe(
      "OCP 4.18.22: A pin with neither a revision nor values is no pin: remove it instead",
    );
    expect(pinsProblem(PINS, touched(NO_PIN_EDITS, "4.20.9", { values: null, removed: true }))).toBeNull();
    const [a, b] = withNewRow(withNewRow([]));
    const added = (rows: PinsEdit["added"]): PinsEdit => ({ ...NO_PIN_EDITS, added: rows });
    expect(pinsProblem(PINS, added([{ ...a, version: "4.21" }]))).toMatch(/^New pin 1: A pin is keyed by the full version/);
    expect(pinsProblem(PINS, added([{ ...a, version: "4.21.3" }]))).toMatch(/^New pin 1: Give the chart revision/);
    // A version the add-on pins, even one removed here, is changed, not added again.
    const removed = touched(added([{ ...a, version: "4.16.27", revision: "2.0.0" }]), "4.16.27", { removed: true });
    expect(pinsProblem(PINS, removed)).toBe("New pin 1: OCP 4.16.27 is pinned already");
    const twice = added([
      { ...a, version: "4.21.3", revision: "1" },
      { ...b, version: "4.21.3", revision: "2" },
    ]);
    expect(pinsProblem(PINS, twice)).toBe("New pin 1: OCP 4.21.3 is pinned already");
  });
});
