import { describe, expect, it } from "vitest";
import { groupByTeam, homeOf, retryUnlessRefused } from "./model";

describe("retryUnlessRefused", () => {
  it("never retries what the service refused", () => {
    expect(retryUnlessRefused(0, { status: 404, code: "NOT_FOUND", detail: "unknown" })).toBe(false);
    expect(retryUnlessRefused(0, { status: 422, code: "AMBIGUOUS", detail: "ambiguous" })).toBe(false);
  });

  it("retries a server error or a lost request once", () => {
    expect(retryUnlessRefused(0, { status: 502, detail: "bad gateway" })).toBe(true);
    expect(retryUnlessRefused(0, new Error("network"))).toBe(true);
    expect(retryUnlessRefused(1, new Error("network"))).toBe(false);
  });
});

describe("groupByTeam", () => {
  it("groups by team, teams by name, each team's items in their order", () => {
    const items = [
      { team: "zeta", name: "a" },
      { team: "alpha", name: "b" },
      { team: "zeta", name: "c" },
    ];
    expect(groupByTeam(items)).toEqual([
      ["alpha", [{ team: "alpha", name: "b" }]],
      ["zeta", [{ team: "zeta", name: "a" }, { team: "zeta", name: "c" }]],
    ]);
  });
});

describe("homeOf", () => {
  const clusters = { href: "/clusters", label: "Back to clusters" };
  const addons = { href: "/addons", label: "Back to add-ons" };

  it("leads a hosted cluster back to the clusters, any other kind to the add-ons", () => {
    expect(homeOf("hosted", "x")).toEqual(clusters);
    expect(homeOf("mce", "x")).toEqual(addons);
    expect(homeOf("upi", "x")).toEqual(addons);
  });

  it("reads the kind from the key until the page knows it; a bare name is a hosted cluster's", () => {
    expect(homeOf(undefined, "hub")).toEqual(addons);
    expect(homeOf(undefined, "mce:site1:prod:mce-a")).toEqual(addons);
    expect(homeOf(undefined, "hosted:site1:prod:mce-a:ocp4-prod-a-site1")).toEqual(clusters);
    expect(homeOf(undefined, "ocp4-prod-a-site1")).toEqual(clusters);
  });
});
