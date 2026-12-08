import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api-client";
import { AMBIGUOUS_WRITE_HINT } from "@/lib/write-errors";
import type { FileDiff, MRDetail } from "@/types";
import {
  actionErrorTitle, BRANCH_MOVED, changedFiles, editableFiles, editDiff, editErrorTitle, fileBadge, initialContents, isOwnChange, loadErrorTitle,
  lockedFileCount, newFileContent, stateTone,
} from "./model";

const file = (over: Partial<FileDiff>): FileDiff => ({
  old_path: "a.yaml", new_path: "a.yaml", diff: "", new_file: false, renamed_file: false, deleted_file: false, ...over,
});
const added = (path: string, lines: string[], noNewline = false) =>
  file({ old_path: path, new_path: path, new_file: true, diff: [`@@ -0,0 +1,${lines.length} @@`, ...lines.map((l) => `+${l}`), ...(noNewline ? ["\\ No newline at end of file"] : [])].join("\n") });
const problem = (status: number, code: string) => new ApiError(status, { code, detail: code } as never, code);

describe("the merge request page model", () => {
  it("rebuilds an added file from its diff, with its last newline only when it has one", () => {
    expect(newFileContent(added("x.yaml", ["a: 1", "b: 2"]))).toBe("a: 1\nb: 2\n");
    expect(newFileContent(added("x.yaml", ["a: 1"], true))).toBe("a: 1");
    expect(newFileContent(file({ new_file: true, diff: "--- /dev/null\n+++ b/x.yaml\n+a: 1" }))).toBe("a: 1\n");
  });

  it("offers only the files the MR adds for editing, and counts the changed ones it cannot rebuild", () => {
    const diffs = [added("new.yaml", ["a: 1"]), file({ new_path: "changed.yaml", diff: "@@ -1 +1 @@\n-a\n+b" }), file({ deleted_file: true }), file({ new_file: true, diff: "" })];
    expect(editableFiles(diffs).map((d) => d.new_path)).toEqual(["new.yaml"]);
    expect(lockedFileCount(diffs)).toBe(1);
  });

  it("commits and shows only the files whose text changed", () => {
    const editable = [added("one.yaml", ["a: 1"]), added("two.yaml", ["b: 2"])];
    const contents = initialContents(editable);
    expect(contents).toEqual({ "one.yaml": "a: 1\n", "two.yaml": "b: 2\n" });
    expect(changedFiles(editable, contents)).toEqual([]);
    expect(editDiff(editable, contents)).toBe("");

    const edited = { ...contents, "two.yaml": "b: 3\n" };
    expect(changedFiles(editable, edited)).toEqual([{ path: "two.yaml", content: "b: 3\n" }]);
    expect(editDiff(editable, edited)).toBe("--- a/two.yaml\n+++ b/two.yaml\n@@ ... @@\n-b: 2\n+b: 3\n ");
  });

  it("badges a new, deleted or renamed file, and not a changed one", () => {
    expect(fileBadge(file({ new_file: true }))?.label).toBe("new");
    expect(fileBadge(file({ deleted_file: true }))?.label).toBe("deleted");
    expect(fileBadge(file({ renamed_file: true }))?.label).toBe("renamed");
    expect(fileBadge(file({}))).toBeNull();
  });

  it("colours a merged, a closed and any other MR apart", () => {
    expect(stateTone("merged")).toContain("chart-5");
    expect(stateTone("closed")).toContain("status-error");
    expect(stateTone("opened")).toBe(stateTone("locked"));
  });

  it("knows the requester's own change once both are known", () => {
    const mr = { author: { username: "alice" } } as MRDetail;
    expect(isOwnChange(mr, "alice")).toBe(true);
    expect(isOwnChange(mr, "bob")).toBe(false);
    expect(isOwnChange(mr, undefined)).toBe(false);
    expect(isOwnChange(undefined, "alice")).toBe(false);
  });

  it("titles a refused action by why, and an unconfirmed one as possibly done", () => {
    expect(actionErrorTitle(problem(403, "SELF_APPROVAL"))).toBe("You requested this change, so another admin must approve it.");
    expect(actionErrorTitle(problem(409, "NOT_MERGEABLE"))).toBe("GitLab cannot merge this MR right now");
    expect(actionErrorTitle(problem(502, "AMBIGUOUS_WRITE"))).toBe(AMBIGUOUS_WRITE_HINT);
    expect(actionErrorTitle(new Error("offline"))).toBe("The action failed");
  });

  it("says a refused edit was refused, and an edit on a moved branch that the branch moved", () => {
    expect(editErrorTitle(problem(409, "REVISION_CONFLICT"))).toBe(BRANCH_MOVED);
    expect(editErrorTitle(problem(422, "VALIDATION_ERROR"))).toBe("The edit was refused");
    expect(editErrorTitle(problem(502, "AMBIGUOUS_WRITE"))).toBe(AMBIGUOUS_WRITE_HINT);
  });

  it("tells an MR that does not exist from one that could not be read", () => {
    expect(loadErrorTitle(problem(404, "NOT_FOUND"))).toBe("This merge request does not exist or is not a Wingman MR");
    expect(loadErrorTitle(problem(503, "UPSTREAM_UNAVAILABLE"))).toBe("The merge request could not be loaded");
  });
});
