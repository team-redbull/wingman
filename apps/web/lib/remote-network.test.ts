import { describe, expect, it } from "vitest";
import { networkIn, requestNetwork, setRequestNetwork, shownInRemote, switchTarget, withNetwork } from "./remote-network";

describe("the shown network in the URL (ADR-0081)", () => {
  it("reads it from a query string, an empty one as none", () => {
    expect(networkIn("?network=network2")).toBe("network2");
    expect(networkIn(new URLSearchParams("site=s&network=network3"))).toBe("network3");
    expect(networkIn("?network=")).toBeNull();
    expect(networkIn("")).toBeNull();
  });

  it("sets or removes it, keeping every other parameter and the hash", () => {
    expect(withNetwork("/clusters", "network2")).toBe("/clusters?network=network2");
    expect(withNetwork("/clusters?site=site1#top", "network2")).toBe("/clusters?site=site1&network=network2#top");
    expect(withNetwork("/clusters?network=network2&site=site1", null)).toBe("/clusters?site=site1");
    expect(withNetwork("/clusters?network=network2", null)).toBe("/clusters");
    expect(withNetwork("/clusters?network=network2", "network3")).toBe("/clusters?network=network3");
  });

  it("leaves a link to another site as it is", () => {
    expect(withNetwork("https://gitlab.example.com/x", "network2")).toBe("https://gitlab.example.com/x");
    expect(withNetwork("//gitlab.example.com/x", "network2")).toBe("//gitlab.example.com/x");
  });

  it("knows the pages another network's copy can show", () => {
    for (const path of ["/", "/clusters", "/clusters/ocp4-prod-x-site1", "/clusters/ocp4-prod-x-site1/addons", "/specs", "/specs/web", "/infrastructure", "/mces", "/seeds", "/policies", "/docs", "/docs/x", "/settings"]) {
      expect(shownInRemote(path), path).toBe(true);
    }
    for (const path of ["/clusters/new", "/specs/new", "/specs/web/edit", "/mces/ocp4-prod-mce-site1-a", "/seeds/ocp4-prod-seed-site1-az1-a", "/approvals", "/audit", "/lints", "/inventory", "/configs", "/quick-links", "/addons"]) {
      expect(shownInRemote(path), path).toBe(false);
    }
  });

  it("switches a detail page to its list, filters left behind", () => {
    expect(switchTarget("/clusters/ocp4-prod-x-site1", "network2")).toBe("/clusters?network=network2");
    expect(switchTarget("/clusters/ocp4-prod-x-site1/addons", null)).toBe("/clusters");
    expect(switchTarget("/specs/web", "network2")).toBe("/specs?network=network2");
    expect(switchTarget("/mces/ocp4-prod-mce-site1-a", "network2")).toBe("/mces?network=network2");
    expect(switchTarget("/seeds/ocp4-prod-seed-site1-az1-a", "network2")).toBe("/seeds?network=network2");
    expect(switchTarget("/policies", "network2")).toBe("/policies?network=network2");
    expect(switchTarget("/", null)).toBe("/");
  });

  it("holds the network the API client sends reads to", () => {
    setRequestNetwork("network2");
    expect(requestNetwork()).toBe("network2");
    setRequestNetwork(null);
    expect(requestNetwork()).toBeNull();
  });
});
