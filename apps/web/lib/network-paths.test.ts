import { describe, expect, it } from "vitest";
import { notAvailableText, readOnlyHint, routeRequest } from "./network-paths";

const N = "network2";
const BASE = "/api/day1/networks/network2";

describe("routeRequest (ADR-0081)", () => {
  it("leaves every request as it is while this network is shown", () => {
    expect(routeRequest("/api/day1/clusters", "GET", null)).toEqual({ kind: "send", path: "/api/day1/clusters" });
    expect(routeRequest("/api/day1/clusters/x", "PATCH", null)).toEqual({ kind: "send", path: "/api/day1/clusters/x" });
    expect(routeRequest("/api/day2/addons", "GET", null)).toEqual({ kind: "send", path: "/api/day2/addons" });
  });

  it.each([
    ["/api/day1/clusters", `${BASE}/clusters`],
    ["/api/day1/clusters/drift-summary", `${BASE}/clusters/drift-summary`],
    ["/api/day1/clusters/ocp4-prod-x-site1?site=site1&mce=m", `${BASE}/clusters/ocp4-prod-x-site1?site=site1&mce=m`],
    ["/api/day1/clusters/ocp4-prod-x-site1/drift", `${BASE}/clusters/ocp4-prod-x-site1/drift`],
    ["/api/day1/clusters/ocp4-prod-x-site1/current-yaml", `${BASE}/clusters/ocp4-prod-x-site1/current-yaml`],
    ["/api/day1/clusters/ocp4-prod-x-site1/network?site=site1", `${BASE}/clusters/ocp4-prod-x-site1/network?site=site1`],
    ["/api/day1/clusters/ocp4-prod-x-site1/scale", `${BASE}/clusters/ocp4-prod-x-site1/scale`],
    ["/api/day1/clusters/ocp4-prod-x-site1/scale-run", `${BASE}/clusters/ocp4-prod-x-site1/scale-run`],
    ["/api/day1/clusters/ocp4-prod-x-site1/status?mce=m", `${BASE}/clusters/ocp4-prod-x-site1/status?mce=m`],
    ["/api/day1/mces", `${BASE}/mces`],
    ["/api/day1/specs", `${BASE}/specs`],
    ["/api/day1/specs/web", `${BASE}/specs/web`],
    ["/api/day1/specs/web/clusters", `${BASE}/specs/web/clusters`],
    ["/api/day1/specs/web/drift", `${BASE}/specs/web/drift`],
    ["/api/day1/policies", `${BASE}/policies`],
    ["/api/day1/freezes", `${BASE}/freezes`],
    ["/api/day2/clusters/ocp4-prod-x-site1/addons?mce=m", `${BASE}/day2/clusters/ocp4-prod-x-site1/addons?mce=m`],
  ])("sends the mirrored read %s to the other network's copy", (path, sent) => {
    expect(routeRequest(path, "GET", N)).toEqual({ kind: "send", path: sent });
  });

  it("keeps the login, the networks and the builds this network's", () => {
    for (const path of ["/api/auth/config", "/api/day1/networks", "/api/day1/build", "/api/day2/build"]) {
      expect(routeRequest(path, "GET", N)).toEqual({ kind: "send", path });
    }
    expect(routeRequest("/api/auth/dev-login", "POST", N)).toEqual({ kind: "send", path: "/api/auth/dev-login" });
  });

  it("refuses a write before it is sent: the network is read-only here", () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect(routeRequest("/api/day1/clusters/x", method, N)).toEqual({
        kind: "refuse", status: 403, code: "FORBIDDEN", detail: "network2 is read-only here",
      });
    }
    expect(routeRequest("/api/day2/clusters/x/addons/team/chart", "POST", N)).toMatchObject({ kind: "refuse", status: 403 });
  });

  it("answers any other read as not available, unsent, never this network's", () => {
    for (const path of [
      "/api/day1/approvals", "/api/day1/clusters/x/history", "/api/day1/clusters/x/status/stream", "/api/day1/clusters/x/nodes",
      "/api/day1/mces/m/zones", "/api/day1/inventory", "/api/day1/specs/template", "/api/day1/specs/web/history",
      "/api/day1/specs/web/rollout", "/api/day1/clusters/name-suggestion?site=s", "/api/day2/addons", "/api/day2/clusters/x",
    ]) {
      expect(routeRequest(path, "GET", N)).toEqual({
        kind: "refuse", status: 501, code: "FEATURE_DISABLED", detail: "Not available for network2",
      });
    }
  });

  it("reads the clusters' live phases, a read sent as a POST, with a GET of the copy's", () => {
    expect(routeRequest("/api/day1/clusters/bulk-status", "POST", N)).toEqual({
      kind: "send", path: `${BASE}/clusters/bulk-status`, asGet: true,
    });
  });

  it("encodes the network in the path", () => {
    expect(routeRequest("/api/day1/clusters", "GET", "net 2")).toEqual({ kind: "send", path: "/api/day1/networks/net%202/clusters" });
  });

  it("says it in few words", () => {
    expect(readOnlyHint(N)).toBe("network2 is read-only here");
    expect(notAvailableText(N)).toBe("Not available for network2");
  });
});
