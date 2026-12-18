import { describe, expect, it } from "vitest";
import { CLUSTER_TABS, clusterTabHref, requestedTab, requestedView } from "@/lib/cluster-tabs";

describe("the cluster page's tabs (ADR-0078)", () => {
  it("opens the tab ?tab= names, and Overview for anything else", () => {
    for (const tab of CLUSTER_TABS) expect(requestedTab(tab)).toBe(tab);
    expect(requestedTab(null)).toBe("overview");
    expect(requestedTab("servers")).toBe("overview");
    expect(requestedTab("")).toBe("overview");
  });

  it("opens Nodepools for an old link to the Nodes or YAML tab, YAML's on the YAML view", () => {
    expect(requestedTab("nodes")).toBe("nodepools");
    expect(requestedTab("yaml")).toBe("nodepools");
    expect(requestedView("yaml")).toBe("yaml");
    expect(requestedView("nodes")).toBe("nodepools");
    expect(requestedView("nodepools", "yaml")).toBe("yaml");
    expect(requestedView(null)).toBe("nodepools");
  });

  it("links a tab beside the page's site and MCE, or alone for a cluster found by its name", () => {
    expect(clusterTabHref("ocp4-prod-solr-site1-a", "?site=site1&mce=ocp4-prod-mce-site1-a", "nodepools")).toBe(
      "/clusters/ocp4-prod-solr-site1-a?site=site1&mce=ocp4-prod-mce-site1-a&tab=nodepools"
    );
    expect(clusterTabHref("a b", "", "drift")).toBe("/clusters/a%20b?tab=drift");
    expect(requestedTab(new URLSearchParams(clusterTabHref("x", "", "nodepools").split("?")[1]).get("tab"))).toBe("nodepools");
  });
});
