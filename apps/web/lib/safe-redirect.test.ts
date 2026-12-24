import { describe, expect, it } from "vitest";
import { safeRedirect } from "./safe-redirect";

describe("safeRedirect", () => {
  it("keeps a same-site path with its query and hash", () => {
    expect(safeRedirect("/clusters/ocp4-prod-owl-site1")).toBe("/clusters/ocp4-prod-owl-site1");
    expect(safeRedirect("/clusters?upgrade=available#top")).toBe("/clusters?upgrade=available#top");
    expect(safeRedirect("/")).toBe("/");
  });

  it("is the root without a target, or for anything that is not a path", () => {
    expect(safeRedirect(null)).toBe("/");
    expect(safeRedirect("")).toBe("/");
    expect(safeRedirect("clusters")).toBe("/");
    expect(safeRedirect("https://elsewhere.example/")).toBe("/");
    expect(safeRedirect("javascript:alert(1)")).toBe("/");
  });

  it("refuses a path the browser reads as another site", () => {
    expect(safeRedirect("//elsewhere.example/x")).toBe("/");
    expect(safeRedirect("/\\elsewhere.example/x")).toBe("/");
    expect(safeRedirect("/\t/elsewhere.example/x")).toBe("/");
    expect(safeRedirect("/\n/elsewhere.example")).toBe("/");
  });
});
