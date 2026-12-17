import { describe, expect, it } from "vitest";
import type { FlavorAddons } from "@/types";
import type { Destination } from "@/types/day2";
import { candidatesFor, flavorRemoveBlock, groupByTeam, homeOf, retryUnlessRefused } from "./model";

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

describe("candidatesFor", () => {
  const dest = (id: string, name: string, mce: string): Destination =>
    ({ id, name, mce, kind: "hosted", site: "site1", env: "prod", ocp_version: null, argo: null, teams: [], in_day1: true, warnings: [] });
  const all = [dest("hosted:a", "web", "mce-a"), dest("hosted:b", "web", "mce-b"), dest("hosted:c", "db", "mce-a")];

  it("takes the ids the 422 lists", () => {
    const error = { status: 422, code: "AMBIGUOUS_DESTINATION", detail: "web names 2", details: { candidates: ["hosted:x", "hosted:y"] } };
    expect(candidatesFor(error, all, "web", undefined)).toEqual(["hosted:x", "hosted:y"]);
  });

  it("else the destinations of that name, on the MCE when one narrows it", () => {
    const error = { status: 404, detail: "unknown" };
    expect(candidatesFor(error, all, "web", undefined)).toEqual(["hosted:a", "hosted:b"]);
    expect(candidatesFor(error, all, "web", "mce-b")).toEqual(["hosted:b"]);
    expect(candidatesFor(error, undefined, "web", undefined)).toEqual([]);
  });
});

describe("flavorRemoveBlock", () => {
  const gold: FlavorAddons = {
    cluster: "ocp4-prod-lark-site1",
    flavor: "gold",
    version: "3",
    addons: [{ team: "platform", name: "cert-manager", version: "main" }],
    error: null,
  };
  const own = (team: string, name: string) => ({ team, name, source: "cluster" });

  it("names the flavor and its version for an add-on the flavor lists, by team and name", () => {
    expect(flavorRemoveBlock(gold, own("platform", "cert-manager"))).toBe(
      "platform/cert-manager comes from this cluster's flavor gold v3, so it stays on the cluster: remove it from the flavor instead. Its values here are yours to change.",
    );
    // Another team's chart of that name is not the flavor's
    expect(flavorRemoveBlock(gold, own("observability", "cert-manager"))).toBeNull();
    expect(flavorRemoveBlock(gold, own("platform", "grafana"))).toBeNull();
  });

  it("blocks nothing for a cluster with no flavor, before day1 answers, or for a fleet default", () => {
    const none: FlavorAddons = { ...gold, flavor: null, version: null, addons: [] };
    expect(flavorRemoveBlock(none, own("platform", "cert-manager"))).toBeNull();
    expect(flavorRemoveBlock(undefined, own("platform", "cert-manager"))).toBeNull();
    expect(flavorRemoveBlock(gold, { team: "platform", name: "cert-manager", source: "fleet-default" })).toBeNull();
  });

  it("blocks every removal when day1 cannot read what the flavor lists, with its reason", () => {
    const unknown: FlavorAddons = { ...gold, addons: null, error: "flavor 'gold' v3 is not in the specs repo" };
    expect(flavorRemoveBlock(unknown, own("platform", "grafana"))).toBe(
      "Wingman cannot check whether this cluster's flavor gold v3 lists platform/grafana, so it is not removed: flavor 'gold' v3 is not in the specs repo",
    );
  });
});
