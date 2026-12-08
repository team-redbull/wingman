import { describe, expect, it } from "vitest";
import type { TemplateField } from "@/types";
import {
  chartClusterName, defaultOverrides, formatVariableName, labelForPath, missingRequired, pruneEmpty, setValueAtPath, summarizeValue,
} from "./form-values";

describe("the create form's values", () => {
  it("names an input as the customer reads it", () => {
    expect(formatVariableName("owner_merkaz")).toBe("Owner Merkaz");
    expect(formatVariableName("infra_env")).toBe("Node type");
    expect(labelForPath("nodepools[1].configs[0].name")).toBe("Nodepool 2 › Config 1 › Name");
  });

  it("finds every required input left empty, at any depth, but not a locked one, a config list or the mirrors", () => {
    const schema: TemplateField[] = [
      { name: "owner_mador", type: "string", required: true },
      { name: "platform", type: "string", required: true },
      { name: "image_content_sources", type: "list", required: true },
      {
        name: "nodepools", type: "list", required: true,
        fields: [{ name: "infra_env", type: "string", required: true }, { name: "configs", type: "list", required: true }],
      },
    ];
    const values = { owner_mador: "", platform: "", nodepools: [{ infra_env: "r760" }, { infra_env: "" }] };
    expect(missingRequired(schema, values, new Map([["platform", "x"]]))).toEqual(["owner_mador", "nodepools[1].infra_env"]);
    expect(missingRequired(schema, { nodepools: [] }, new Map())).toEqual(["owner_mador", "platform", "nodepools"]);
  });

  it("sets a nested value, drops blank leaves, and starts from the declared defaults", () => {
    expect(setValueAtPath({ a: { b: 1 }, c: 2 }, "a.d", 3)).toEqual({ a: { b: 1, d: 3 }, c: 2 });
    expect(setValueAtPath({ a: [1] }, "a.b", 3)).toEqual({ a: { b: 3 } });
    expect(pruneEmpty({ a: "", b: { c: "" }, d: { e: 0 }, f: [] })).toEqual({ d: { e: 0 }, f: [] });
    expect(defaultOverrides([
      { path: "a.b", type: "integer", default: 1 }, { path: "c", type: "string", default: null }, { path: "d", type: "boolean", default: false },
    ])).toEqual({ a: { b: 1 }, d: false });
  });

  it("strips ocp4- for the chart's clusterName, and sums a value up for the review", () => {
    expect(chartClusterName("ocp4-prod-web-site1-a")).toBe("prod-web-site1-a");
    expect(chartClusterName("prod-ocp4-x")).toBe("prod-ocp4-x");
    expect(summarizeValue([1])).toBe("1 item");
    expect(summarizeValue([1, 2])).toBe("2 items");
    expect(summarizeValue({ a: 1 })).toBe("configured");
    expect(summarizeValue("")).toBe("—");
    expect(summarizeValue(0)).toBe("0");
  });
});
